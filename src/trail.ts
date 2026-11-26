import type { Song } from './music.ts'
import { five, song, SONGS } from './songs.ts'

export const PASS = 80 // % needed to complete a step
export const FASTER = 90 // % on a speed drill that raises its tempo by STEP_BPM next time
export const STEP_BPM = 8

export type Step = { kind: 'drill' | 'speed' | 'song'; title: string; learn: string[]; song: Song; staff?: boolean }
export type Unit = { title: string; steps: Step[] }

const drill = (id: string, title: string, bpm: number, melody: string, learn: string[], o: { bar?: number; staff?: boolean; kind?: Step['kind'] } = {}): Step =>
  ({ kind: o.kind ?? 'drill', title, learn, staff: o.staff, song: song(id, title, 'Treino', 0, bpm, melody, o.bar) })
const speed = (id: string, title: string, melody: string, learn: string[]): Step => drill(id, title, 60, melody, learn, { kind: 'speed' })
const tune = (id: string, learn: string[], staff?: boolean): Step => {
  const s = SONGS.find(x => x.id === id)!
  return { kind: 'song', title: s.title, learn, song: s, staff }
}

const SPEED_RULE = `Treino de velocidade: toque no modo No tempo, a 100%. Cada vez que passar de ${FASTER}%, o andamento sobe ${STEP_BPM} bpm na próxima.`
const UP5 = five('C4:.5 D4:.5 E4:.5 F4:.5 G4:.5 F4:.5 E4:.5 D4:.5 | ')
// thumb under on the way up, middle finger over on the way down
const SCALE_UP = 'C4@1 D4@2 E4@3 F4@1 G4@2 A4@3 B4@4 C5@5', SCALE_DOWN = 'C5@5 B4@4 A4@3 G4@2 F4@1 E4@3 D4@2 C4@1'
const eighths = (m: string) => m.replace(/(@\d)/g, '$1:.5') + ' | '
const SCALE = eighths(SCALE_UP + ' ' + SCALE_DOWN)
const THIRDS = five('C4:.5 E4:.5 D4:.5 F4:.5 E4:.5 G4:.5 F4:.5 D4:.5 | ')
// black keys with 3, white keys with 1, and 2 where two whites meet (Mi-Fá)
const CHROMA_UP = 'C4@1 C#4@3 D4@1 D#4@3 E4@1 F4@2 F#4@3 G4@1', CHROMA_DOWN = 'G4@1 F#4@3 F4@2 E4@1 D#4@3 D4@1 C#4@3 C4@1'
const CHROMA = eighths(CHROMA_UP + ' ' + CHROMA_DOWN)

// Each unit: three drills, then a song. Difficulty rises from unit to unit.
export const TRAIL: Unit[] = [
  { title: 'Primeiras notas', steps: [
    drill('u1a', 'Sopro e o Dó', 70, five('C4:4 | C4:4 | C4:2 C4:2 | C4:2 C4:2 | C4:4'), [
      'Segure a escaleta com a mão esquerda e toque com a direita. Sopre de forma contínua e suave, como quem embaça um vidro: é o ar que faz o som, a tecla só escolhe a nota.',
      'Para começar cada nota com clareza, diga “tu” no bocal. Notas seguidas na mesma tecla são separadas só com a língua, sem parar o sopro.',
      'O Dó é a tecla branca logo à esquerda do grupo de duas teclas pretas. Coloque o polegar nele.',
    ]),
    drill('u1b', 'Dó, Ré, Mi', 70, five('C4:2 D4:2 | E4:2 D4:2 | C4 D4 E4 D4 | C4 D4 E4 D4 | C4:4'), [
      'Um dedo para cada tecla: polegar no Dó, indicador no Ré, médio no Mi. Os dedos são numerados de 1 (polegar) a 5 (mínimo).',
      'Mantenha os dedos curvos e relaxados, encostados nas teclas. Só o dedo que toca se move.',
    ]),
    drill('u1c', 'Sobe e desce', 80, five('C4 D4 E4:2 | E4 D4 C4:2 | C4 E4 D4:2 | E4 D4 C4:2 | C4 D4 E4 D4 | C4:4'), [
      'Agora as notas mudam de direção e aparece o primeiro salto: do Dó direto para o Mi, pulando o Ré.',
      'Olhe a próxima nota antes de ela chegar na linha. Ler um passo à frente é o hábito mais importante de quem toca.',
    ]),
    tune('buns', ['Sua primeira música usa só Dó, Ré e Mi. No terceiro compasso as notas são mais curtas (colcheias): duas por tempo.']),
  ] },
  { title: 'Cinco dedos', steps: [
    drill('u2a', 'De Dó a Sol', 80, five('C4 D4 E4 F4 | G4:2 G4:2 | G4 F4 E4 D4 | C4:2 C4:2 | C4 D4 E4 F4 | G4 F4 E4 D4 | C4:4'), [
      'Posição de cinco dedos: cada dedo fica sobre uma tecla, do Dó (1) ao Sol (5). A mão não sai do lugar.',
      'O anelar (4) e o mínimo (5) são os mais fracos. Toque Fá e Sol com a mesma firmeza das outras notas.',
    ]),
    drill('u2b', 'Saltos', 80, five('C4 E4 G4 E4 | C4 E4 G4:2 | G4 E4 C4 E4 | G4 E4 C4:2 | C4 G4 C4 G4 | C4:4'), [
      'A distância entre duas notas se chama intervalo. De Dó a Mi é uma terça; de Dó a Sol, uma quinta.',
      'Dó, Mi e Sol juntos formam o acorde de Dó maior. Tocados um de cada vez, como aqui, são um arpejo.',
    ]),
    speed('u2c', 'Cinco dedos veloz', UP5.repeat(3) + 'C4@1:4', [
      SPEED_RULE,
      'Velocidade vem de relaxar, não de forçar. O andamento certo é o mais rápido em que tudo ainda sai limpo.',
    ]),
    tune('mary', ['Usa quatro notas da posição de cinco dedos: Dó, Ré, Mi e Sol. Atenção ao salto do Mi para o Sol.']),
  ] },
  { title: 'Ritmo', steps: [
    drill('u3a', 'Figuras', 80, five('G4:4 | G4:2 G4:2 | G4 G4 G4 G4 | ' + 'G4:.5 '.repeat(8) + '| G4 G4 G4:2 | G4:4'), [
      'Cada nota tem uma duração, contada em tempos: a semibreve vale 4, a mínima vale 2, a semínima vale 1 e a colcheia vale meio.',
      'O compasso agrupa os tempos. Em 4/4 cada compasso tem quatro: conte “1, 2, 3, 4” junto com o metrônomo.',
      'Aqui a nota não muda, só o ritmo. Separe cada nota com a língua (“tu”).',
    ]),
    drill('u3b', 'Longas e curtas', 80, five('C4:2 E4:2 | D4 D4 E4:2 | F4:2 E4 D4 | C4:4 | E4 E4 F4 G4 | G4:2 F4:2 | E4 D4 C4 D4 | C4:4'), [
      'Segure as notas longas até o fim: uma mínima só termina quando o segundo tempo acaba.',
      'No modo No tempo, o resumo mostra se você está entrando adiantado ou atrasado.',
    ]),
    drill('u3c', 'Colcheias', 76, five('C4:.5 C4:.5 D4:.5 D4:.5 E4:.5 E4:.5 D4 | E4:.5 E4:.5 F4:.5 F4:.5 G4:2 | G4:.5 F4:.5 E4:.5 D4:.5 C4 E4 | D4:.5 C4:.5 D4:.5 E4:.5 C4:2'), [
      'Colcheias dividem o tempo em dois. Conte “1 e 2 e 3 e 4 e”: uma nota no número, outra no “e”.',
    ]),
    tune('ode', ['Tema da Nona Sinfonia de Beethoven. Novidade: a semínima pontuada. O ponto aumenta a nota em metade do valor, então ela dura um tempo e meio e a colcheia seguinte completa o segundo tempo.']),
  ] },
  { title: 'Escala de Dó maior', steps: [
    drill('u4a', 'A escala', 80, `${SCALE_UP} ${SCALE_DOWN} C4@1:4`, [
      'São oito notas para cinco dedos, então o polegar passa por baixo. Na subida, toque Dó, Ré, Mi com os dedos 1, 2, 3, passe o polegar por baixo para o Fá e siga 1, 2, 3, 4, 5 até o Dó de cima.',
      'Na descida é o contrário: 5, 4, 3, 2, 1 até o Fá, e o dedo médio (3) cruza por cima para o Mi.',
      'Toda escala maior segue o mesmo desenho de tons e semitons: tom, tom, semitom, tom, tom, tom, semitom.',
    ]),
    drill('u4b', 'Terças', 80, 'C4 E4 D4 F4 | E4 G4 F4 A4 | G4 B4 A4 C5 | B4:2 C5:2 | C5 A4 B4 G4 | A4 F4 G4 E4 | F4 D4 E4 C4 | D4:2 C4:2', [
      'Subir a escala pulando uma nota e voltando uma. É o melhor exercício para a mão aprender onde fica cada tecla sem olhar.',
    ]),
    speed('u4c', 'Escala veloz', SCALE.repeat(2) + 'C4@1:4', [
      SPEED_RULE,
      'A escala inteira em colcheias. A passagem do polegar precisa ficar invisível: sem solavanco e sem falha no som.',
    ]),
    tune('twinkle', ['Usa seis notas, de Dó a Lá. Para alcançar o Lá, abra um pouco a mão depois do Sol.']),
  ] },
  { title: 'Leitura de partitura', steps: [
    drill('u5a', 'Notas nas linhas', 70, 'E4:2 G4:2 | B4:2 D5:2 | F5:2 D5:2 | B4:2 G4:2 | E4 G4 B4 G4 | E4:4', [
      'A pauta tem cinco linhas e quatro espaços. Quanto mais alta a nota na pauta, mais agudo o som. A clave de sol, no início, marca a linha do Sol: a segunda de baixo para cima.',
      'Notas nas linhas, de baixo para cima: Mi, Sol, Si, Ré, Fá.',
      'Os passos desta unidade abrem na notação Partitura. As teclas continuam acendendo para ajudar.',
    ], { staff: true }),
    drill('u5b', 'Notas nos espaços', 70, 'F4:2 A4:2 | C5:2 E5:2 | C5:2 A4:2 | F4 A4 C5 A4 | F4:4', [
      'Notas nos espaços, de baixo para cima: Fá, Lá, Dó, Mi.',
      'O Dó central, onde fica o seu polegar, cai abaixo da pauta, numa linha extra chamada linha suplementar.',
    ], { staff: true }),
    drill('u5c', 'Lendo de verdade', 76, 'C4 D4 E4 F4 | G4:2 E4:2 | F4 A4 G4 B4 | C5:4 | C5 B4 A4 G4 | F4:2 A4:2 | G4 E4 F4 D4 | C4:4', [
      'Linhas e espaços misturados. Não decore nota por nota: repare no desenho. Se a nota sobe um degrau na pauta, a tecla é a vizinha; se pula uma linha, pula uma tecla.',
      'As figuras também estão ali: nota branca sem haste é semibreve (4 tempos), branca com haste é mínima (2) e preta com haste é semínima (1).',
    ], { staff: true }),
    tune('jacques', ['Primeira música lida direto na partitura. Aparece o Sol grave, abaixo do Dó central, e um trecho em colcheias, que são as notas unidas por uma barra.'], true),
  ] },
  { title: 'Agilidade', steps: [
    drill('u6a', 'Nota pontuada', 84, five('C4:1.5 D4:.5 E4:2 | E4:1.5 F4:.5 G4:2 | G4:1.5 F4:.5 E4:1.5 D4:.5 | C4:4'), [
      'A semínima pontuada dura um tempo e meio. Conte “1 e 2 e”: ela ocupa “1 e 2” e a colcheia entra no último “e”.',
    ]),
    drill('u6b', 'Repetidas e saltos', 96, five('E4 E4 E4:2 | E4 G4 C4 D4 | E4:4 | F4 F4 F4 F4 | E4 E4 D4 D4 | G4:2 C4:2'), [
      'Para repetir uma nota rápido, não solte a tecla: mantenha o dedo e articule com a língua. Guarde o movimento dos dedos para os saltos.',
    ]),
    speed('u6c', 'Terças velozes', THIRDS.repeat(3) + 'C4@1:4', [
      SPEED_RULE,
      'Terças em colcheias na posição de cinco dedos. Os dedos se alternam (1-3, 2-4, 3-5) e a mão fica parada.',
    ]),
    tune('jingle', ['Reúne tudo desta unidade: notas repetidas, nota pontuada e saltos, a 120 bpm. Se precisar, comece a 70% e vá subindo.']),
  ] },
  { title: 'Teclas pretas', steps: [
    drill('u7a', 'Sustenidos', 76, `${CHROMA_UP} ${CHROMA_DOWN} C4@1:4`, [
      'A tecla preta logo à direita de uma branca é o sustenido dela (♯): meio tom acima. A mesma tecla também é o bemol (♭) da branca seguinte.',
      'Entre Mi e Fá e entre Si e Dó não há tecla preta: elas já são vizinhas de meio tom.',
      'Tocar todas as teclas em sequência, brancas e pretas, é a escala cromática. Use o dedo 3 nas pretas e os dedos 1 e 2 nas brancas.',
    ]),
    drill('u7b', 'Compasso de três', 90, 'A4:2 B4 | C5:2 D5 | E5:3 | D5:2 B4 | G4:2 B4 | A4:2 G#4 | A4:3', [
      'No compasso 3/4 cada compasso tem três tempos: conte “1, 2, 3”, com o primeiro mais forte. É o balanço da valsa.',
      'Este treino está em Lá menor e usa o Sol sustenido, a tecla preta entre o Sol e o Lá.',
    ], { bar: 3 }),
    speed('u7c', 'Cromática veloz', CHROMA.repeat(2) + 'C4@1:4', [
      SPEED_RULE,
      'A escala cromática em colcheias. É o treino que ensina os dedos a achar as teclas pretas sem olhar.',
    ]),
    tune('greensleeves', ['Melodia inglesa do século XVI, em 3/4, com Sol♯, Fá♯ e nota pontuada. É a música mais completa da trilha: quando sair limpa no modo No tempo, a base está feita.']),
  ] },
]

export const STEPS = TRAIL.flatMap(u => u.steps)
const byId = (id: string) => STEPS.find(s => s.song.id === id)!
/** Always available, to play before anything else. */
export const WARMUPS = [byId('u1a'), byId('u2a'), byId('u4a')].map(s => s.song)

/** A local date as 'YYYY-MM-DD', the key of a practice day. */
export const dayKey = (d = new Date()) => d.toLocaleDateString('sv')
/** Days in a row with practice. It ends today, or yesterday when today has not been practised yet, so it lasts the whole day. */
export function streak(days: string[], today = new Date()): number {
  const set = new Set(days), d = new Date(today)
  if (!set.has(dayKey(d))) d.setDate(d.getDate() - 1)
  let n = 0
  while (set.has(dayKey(d))) { n++; d.setDate(d.getDate() - 1) }
  return n
}
