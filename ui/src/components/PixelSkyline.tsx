// A deterministic skyline shared by Lory's chat and the public home page.
// Group the windows by colour to avoid a DOM element per pixel.
function skyline() {
  let seed = 42;
  const roll = (n: number) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };
  const layers: React.ReactNode[] = [];
  const rect = (x: number, y: number, w: number, h: number) =>
    'M' + x + ' ' + y + 'h' + w + 'v' + h + 'h-' + w + 'Z';
  for (const [plane, color] of [
    '#594977',
    '#302d53',
    '#1c1d34',
    '#131423',
  ].entries()) {
    let buildings = '',
      amber = '',
      violet = '',
      lights = '';
    for (let x = 0; x < 320;) {
      const width = 5 + roll(7) + plane;
      const height = Math.floor(
        (9 + roll(22) + 6 * Math.sin(x / 10)) *
          Math.min(1, Math.abs(x - 160) / 90 + 0.2) *
          (1 - plane * 0.12),
      );
      const y = 77 - height;
      buildings += rect(x, y, width, height) + rect(x + 2, y - 2, width - 4, 2);
      if (height > 13 && roll(4) === 0) {
        buildings += rect(x + 3, y - 9, 1, 9);
        lights += rect(x + 3, y - 9, 1, 1);
      }
      for (let i = x + 2; i < x + width - 1; i += 3) {
        for (let j = y + 2; j < 76; j += 3) {
          if (roll(5) > 1) continue;
          const window = rect(i, j, roll(2) + 1, 1);
          if (roll(4) === 0) amber += window;
          else violet += window;
        }
      }
      x += width + roll(3);
    }
    layers.push(
      <g key={plane}>
        <path fill={color} d={buildings} />
        <path fill="#8d83df" opacity=".52" d={violet} />
        <path fill="#ffa574" opacity=".88" d={amber} />
        <path fill="#ff835d" className="lory-beacon" d={lights} />
      </g>,
    );
  }
  return layers;
}

const city = skyline();
const stars = Array.from({ length: 64 }, (_, i) => (
  <path
    key={i}
    transform={`translate(${((i * 137) % 311) + 4} ${((i * i * 17 + i * 7) % 43) + 4})`}
    d={i % 9 ? 'M0 0h1v1H0z' : 'M0 -2h1v2h2v1h-2v2H0V1h-2V0h2z'}
    fill={i % 5 ? '#beb4ff' : '#ffbc8d'}
    opacity={i % 3 ? '.5' : '.9'}
  />
));

export function PixelSkyline({ wide }: { wide: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 320 84"
      preserveAspectRatio={wide ? 'none' : 'xMidYMax slice'}
      shapeRendering="crispEdges"
    >
      {stars}
      <path
        transform="translate(233 17)"
        fill="#ffe1b0"
        d="M0 0h5v1H3v2H2v5h2v2h2v1h5V9h2v3h-2v2H8v1H2v-1h-3v-2h-2V9h-1V4h1V2h3z"
      />
      {city}
      <path fill="#161620" d="M0 77h320v7H0z" />
      <path fill="#696084" d="M0 77h320v1H0z" />
    </svg>
  );
}
