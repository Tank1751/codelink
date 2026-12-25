import { parseSongText } from '../piano/js/text.js';

export const song = (body, head = 'title: T\nkey: 0\ntime: 4/4\ntempo: 100\n') => parseSongText(head + body).song;
export const scale = 'bar 1\nR: C4/4 D4/4 E4/4 F4/4\nL: C3/1\nbar 2\nR: G4/4 A4/4 B4/4 C5/4\nL: G2/1\n';
