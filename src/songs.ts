import { parse } from './music.ts'
import type { Song } from './music.ts'

export const song = (id: string, title: string, by: string, level: number, bpm: number, melody: string, bar = 4, key = 0): Song =>
  ({ id, title, by, level, bpm, key, bar, notes: parse(melody) })

/** Five-finger position on C: Dó 1, Ré 2, Mi 3, Fá 4, Sol 5. Adds the finger to every note of the position. */
const POS: Record<string, number> = { C4: 1, D4: 2, E4: 3, F4: 4, G4: 5 }
export const five = (m: string) => m.replace(/\b([C-G]4)(?=[:\s]|$)/g, n => `${n}@${POS[n]}`)

// All public domain.
export const SONGS: Song[] = [
  song('buns', 'Pãezinhos Quentes', 'Tradicional', 1, 90,
    five('E4 D4 C4:2 | E4 D4 C4:2 | C4:.5 C4:.5 C4:.5 C4:.5 D4:.5 D4:.5 D4:.5 D4:.5 | E4 D4 C4:2')),
  song('mary', 'Maria Tinha um Carneirinho', 'Tradicional', 1, 100,
    five('E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 D4:2 | E4 G4 G4:2 | E4 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4:4')),
  song('ode', 'Ode à Alegria', 'Beethoven', 2, 100,
    five('E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:.5 D4:2 | E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2')),
  song('twinkle', 'Brilha, Brilha, Estrelinha', 'Tradicional', 2, 100,
    'C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2 | G4 G4 F4 F4 | E4 E4 D4:2 | G4 G4 F4 F4 | E4 E4 D4:2 | C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2'),
  song('jacques', 'Frère Jacques', 'Tradicional', 3, 110,
    'C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2 | G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 | G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 | C4 G3 C4:2 | C4 G3 C4:2'),
  song('jingle', 'Jingle Bells', 'J. Pierpont', 3, 120,
    five('E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:.5 | E4:4 | F4 F4 F4:1.5 F4:.5 | F4 E4 E4 E4:.5 E4:.5 | E4 D4 D4 E4 | D4:2 G4:2 | E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:.5 | E4:4 | F4 F4 F4:1.5 F4:.5 | F4 E4 E4 E4:.5 E4:.5 | G4 G4 F4 D4 | C4:4')),
  song('greensleeves', 'Greensleeves', 'Tradicional', 4, 100,
    '-:2 A4 | C5:2 D5 | E5:1.5 F#5:.5 E5 | D5:2 B4 | G4:1.5 A4:.5 B4 | C5:2 A4 | A4:1.5 G#4:.5 A4 | B4:2 G#4 | E4:2 A4 | C5:2 D5 | E5:1.5 F#5:.5 E5 | D5:2 B4 | G4:1.5 A4:.5 B4 | C5:1.5 B4:.5 A4 | G#4:1.5 F#4:.5 G#4 | A4:3', 3),
  song('bellaciao', 'Bella Ciao', 'Tradicional', 3, 110,
    'E4@4 D4@3 C4@2 B3@1:2 | A4@4 G4@3 F#4@2 E4@1:2 | E4@4 D4@3 C4@2 B3@1:2 | C4@2 D4@3 E4@4 F#4@5:2 | A4@4 G4@3 F#4@2 E4@1:2 | D#4@3 E4@4:2 | B3@1 E4@2 F#4@3 G4@4 E4@2:2 | B3@1 E4@2 F#4@3 G4@4 E4@2:2 | B3@1 E4@2 F#4@3 G4@4:2 | F#4@3 E4@2 G4@4:2 | F#4@3 E4@2:2 | B4@4 B4@4 B4@4:2 | B4@4 A4@3 B4@4 C5@5 C5@5:2 | C5@5 B4@4 A4@3 C5@5 B4@4:2 | B4@4 A4@3 G4@4 F#4@3:2 | B4@5 G4@4 F#4@3 E4@2:4', 4, 7),
  song('lune', 'Au Clair de la Lune', 'Tradicional francesa', 2, 100,
    'C4 C4 C4 D4 | E4:2 D4:2 | C4 E4 D4 D4 | C4:4 | C4 C4 C4 D4 | E4:2 D4:2 | C4 E4 D4 D4 | C4:4 | D4 D4 D4 D4 | A3:2 A3:2 | D4 C4 B3 A3 | G3:4 | C4 C4 C4 D4 | E4:2 D4:2 | C4 E4 D4 D4 | C4:4'),
  song('london', 'A Ponte de Londres', 'Tradicional inglesa', 2, 100,
    'G4:1.5 A4:.5 G4 F4 | E4 F4 G4:2 | D4 E4 F4:2 | E4 F4 G4:2 | G4:1.5 A4:.5 G4 F4 | E4 F4 G4:2 | D4:2 G4:2 | E4 C4:3'),
  song('parabens', 'Parabéns pra Você', 'Patty e Mildred Hill', 3, 100,
    '-:2 G4:.75 G4:.25 | A4 G4 C5 | B4:2 G4:.75 G4:.25 | A4 G4 D5 | C5:2 G4:.75 G4:.25 | G5 E5 C5 | B4 A4 F5:.75 F5:.25 | E5 C5 D5 | C5:3', 3),
]
