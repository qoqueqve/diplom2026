const PALETTE = [
  '#2563eb', // синий
  '#16a34a', // зелёный
  '#ca8a04', // жёлтый
  '#dc2626', // красный
  '#9333ea', // фиолетовый
  '#0891b2', // бирюза
  '#ea580c', // оранжевый
];

function segmentColorByIndex(index) {
  return PALETTE[Number(index) % PALETTE.length];
}

module.exports = { PALETTE, segmentColorByIndex };
