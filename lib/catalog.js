// Catálogo de prueba. Se reemplazará por la búsqueda de Spotify en el paso 4.
const SONGS = [
  ['Gracias a la Vida', 'Violeta Parra', 'Las Últimas Composiciones', 270],
  ['El Baile de los Que Sobran', 'Los Prisioneros', 'Pateando Piedras', 330],
  ['Tren al Sur', 'Los Prisioneros', 'Corazones', 340],
  ['Mira Niñita', 'Los Jaivas', 'Alturas de Machu Picchu', 300],
  ['Todos Juntos', 'Los Jaivas', 'La Ventana', 280],
  ['Un Velero Llamado Libertad', 'José Luis Perales', 'Tiempo', 260],
  ['De Música Ligera', 'Soda Stereo', 'Canción Animal', 210],
  ['Persiana Americana', 'Soda Stereo', 'Signos', 290],
  ['Lamento Boliviano', 'Enanitos Verdes', 'Big Bang', 225],
  ['La Flaca', 'Jarabe de Palo', 'La Flaca', 260],
  ['Rayando el Sol', 'Maná', '¿Dónde Jugarán los Niños?', 255],
  ['Labios Compartidos', 'Maná', 'Amar es Combatir', 300],
  ['Me Gustas Tú', 'Manu Chao', 'Próxima Estación: Esperanza', 240],
  ['Clandestino', 'Manu Chao', 'Clandestino', 150],
  ['Vivir Mi Vida', 'Marc Anthony', '3.0', 250],
  ['La Bicicleta', 'Carlos Vives & Shakira', 'La Bicicleta', 230],
  ['Hips Don\'t Lie', 'Shakira', 'Oral Fixation Vol. 2', 218],
  ['Despacito', 'Luis Fonsi', 'Vida', 228],
  ['Tusa', 'Karol G & Nicki Minaj', 'KG0516', 200],
  ['Bichota', 'Karol G', 'KG0516', 178],
  ['Tití Me Preguntó', 'Bad Bunny', 'Un Verano Sin Ti', 243],
  ['Me Porto Bonito', 'Bad Bunny', 'Un Verano Sin Ti', 178],
  ['Antes de Perderte', 'Duki', 'Antes de Ameri', 190],
  ['Bohemian Rhapsody', 'Queen', 'A Night at the Opera', 355],
  ['Don\'t Stop Me Now', 'Queen', 'Jazz', 209],
  ['Billie Jean', 'Michael Jackson', 'Thriller', 294],
  ['Sweet Child O\' Mine', 'Guns N\' Roses', 'Appetite for Destruction', 356],
  ['Mr. Brightside', 'The Killers', 'Hot Fuss', 222],
  ['Wonderwall', 'Oasis', '(What\'s the Story) Morning Glory?', 258],
  ['Smells Like Teen Spirit', 'Nirvana', 'Nevermind', 301],
  ['Blinding Lights', 'The Weeknd', 'After Hours', 200],
  ['Levitating', 'Dua Lipa', 'Future Nostalgia', 203],
  ['Uptown Funk', 'Mark Ronson ft. Bruno Mars', 'Uptown Special', 270],
  ['Get Lucky', 'Daft Punk', 'Random Access Memories', 369],
  ['Dancing Queen', 'ABBA', 'Arrival', 231],
  ['September', 'Earth, Wind & Fire', 'The Best of EW&F Vol. 1', 215],
  ['Hey Jude', 'The Beatles', 'Hey Jude', 431],
  ['Back in Black', 'AC/DC', 'Back in Black', 255],
  ['Seven Nation Army', 'The White Stripes', 'Elephant', 232],
  ['Rolling in the Deep', 'Adele', '21', 228],
];

const catalog = SONGS.map(([title, artist, album, duration], i) => ({
  id: `demo-${i + 1}`,
  title,
  artist,
  album,
  duration,
}));

function normalize(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function search(query, limit = 20) {
  const q = normalize(String(query || '').trim());
  if (!q) return catalog.slice(0, limit);
  const terms = q.split(/\s+/);
  return catalog
    .filter((s) => {
      const hay = normalize(`${s.title} ${s.artist} ${s.album}`);
      return terms.every((t) => hay.includes(t));
    })
    .slice(0, limit);
}

function getSong(id) {
  return catalog.find((s) => s.id === id) || null;
}

module.exports = { catalog, search, getSong };
