import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import { execFile } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Server as NetServer, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

const YOUTUBE = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'])

/**
 * GET /api/yt?url=<YouTube link> → the video's audio track (title in the X-Title header), fetched with yt-dlp.
 * ponytail: lives in the dev server because the app only runs locally; move it to a real backend if it is ever hosted.
 */
const youtube = (): Plugin => ({
  name: 'youtube-audio',
  configureServer(server) {
    server.middlewares.use('/api/yt', async (req, res) => {
      const fail = (code: number, msg: string) => text(res, code, msg)
      if (foreign(req)) return fail(403, 'Acesso negado.')
      let url: URL
      try { url = new URL(new URL(req.url ?? '', 'http://localhost').searchParams.get('url') ?? '') } catch { return fail(400, 'Link inválido.') }
      if (url.protocol !== 'https:' || !YOUTUBE.has(url.hostname)) return fail(400, 'Use um link do YouTube (https://www.youtube.com/… ou https://youtu.be/…).')

      const dir = await mkdtemp(join(tmpdir(), 'escaleta-'))
      try {
        // no shell, fixed flags, and "--" so the link can never be read as an option
        const out = await new Promise<string>((ok, bad) => execFile('yt-dlp', [
          '--no-playlist', '--max-filesize', '60m', '-f', 'bestaudio[ext=m4a]/bestaudio', '-P', dir, '-o', 'audio.%(ext)s',
          '--print', 'after_move:title', '--print', 'after_move:filepath', '--', url.href,
        ], { timeout: 180_000 }, (err, stdout, stderr) => (err ? bad(new Error(stderr || err.message)) : ok(stdout))))
        const [title, file] = out.trim().split('\n')
        const data = await readFile(file)
        res.setHeader('X-Title', encodeURIComponent(title))
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end(data)
      } catch (e) {
        server.config.logger.error(`yt-dlp: ${e instanceof Error ? e.message : e}`)
        fail(502, 'Não consegui baixar esse vídeo. Confira o link; o detalhe do erro está no terminal do servidor.')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })
  },
})

/**
 * POST /api/vocals (body: an audio file) → the sung part alone, as WAV, separated from the band with Demucs.
 * 501 when Demucs is not installed: the app then transcribes the whole mix, which comes out much rougher.
 * ponytail: on a laptop CPU it takes about one and a half times the song's length; give Demucs a GPU if the wait becomes a problem.
 */
const vocals = (): Plugin => ({
  name: 'vocals',
  configureServer(server) {
    server.middlewares.use('/api/vocals', async (req, res) => {
      if (foreign(req)) return text(res, 403, 'Acesso negado.')
      if (req.method !== 'POST') return text(res, 405, 'Use POST.')
      if (+(req.headers['content-length'] ?? 0) > 200e6) return text(res, 413, 'Arquivo grande demais.')
      const dir = await mkdtemp(join(tmpdir(), 'escaleta-'))
      try {
        await pipeline(req, createWriteStream(join(dir, 'in')))
        // no shell and a fixed input name: nothing from the request reaches the command line
        await new Promise<void>((ok, bad) => execFile('demucs', ['--two-stems', 'vocals', '-n', 'htdemucs', '-o', dir, '--filename', '{stem}.{ext}', join(dir, 'in')],
          { timeout: 1_800_000, maxBuffer: 64e6 }, (err, _out, stderr) => (err ? bad(Object.assign(err, { stderr })) : ok())))
        const data = await readFile(join(dir, 'htdemucs', 'vocals.wav'))
        res.setHeader('Content-Type', 'audio/wav')
        res.end(data)
      } catch (e) {
        const err = e as NodeJS.ErrnoException & { stderr?: string }
        if (err.code === 'ENOENT') return text(res, 501, 'Demucs não está instalado.')
        server.config.logger.error(`demucs: ${err.stderr || err.message}`)
        text(res, 502, 'Não consegui separar a voz; o detalhe do erro está no terminal do servidor.')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })
  },
})

/**
 * A plain http:// request on the HTTPS port gets a redirect to https:// instead of a dropped connection (Safari then says
 * "a conexão de rede foi perdida"). The first byte tells them apart: 22 starts a TLS handshake.
 */
const httpToHttps = (): Plugin => ({
  name: 'http-to-https',
  configureServer(server) {
    const srv = server.httpServer as unknown as NetServer | null
    if (!srv) return
    const tls = srv.listeners('connection') as ((s: Socket) => void)[]
    srv.removeAllListeners('connection')
    srv.on('connection', (socket: Socket) => socket.once('data', (buf: Buffer) => {
      socket.pause()
      socket.unshift(buf)
      if (buf[0] === 22) return tls.forEach(h => h.call(srv, socket))
      const [, path = '/'] = /^[A-Z]+ (\S+)/.exec(buf.toString('latin1')) ?? []
      const host = /\r\nhost: *([^\r\n]+)/i.exec(buf.toString('latin1'))?.[1] ?? 'localhost:5180'
      socket.end(`HTTP/1.1 301 Moved Permanently\r\nLocation: https://${host}${path}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
    }))
  },
})

const text = (res: ServerResponse, code: number, msg: string) => { res.statusCode = code; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(msg) }
/** Only this app's own page may start a download or a separation, not any other site open in the browser. */
const foreign = (req: IncomingMessage) => req.headers['sec-fetch-site'] !== 'same-origin'

// 5173 (Vite's default) is taken by another local project.
// Open to the local network so it can be used on a phone, over HTTPS (self-signed certificate): browsers only allow
// the microphone on localhost or HTTPS.
// ponytail: /api/yt and /api/vocals are open to anyone on the network who loads the page; fine on a home Wi-Fi.
export default defineConfig({ plugins: [react(), youtube(), vocals(), basicSsl(), httpToHttps()], server: { port: 5180, strictPort: true, host: true } })
