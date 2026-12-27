// 16-unit sprites drawn on an integer grid so the silhouettes stay crisp at any size.
const art = {
  screen: (
    <>
      <path fill="#9282dd" d="M1 1h14v1h1v10H9v2h3v1H4v-1h3v-2H0V2h1z" />
      <path fill="#cfc4ff" d="M1 1h14v1H1zM1 10h14v1H1z" />
      <path fill="#242343" d="M1 2h14v8H1z" />
      <path fill="#7df4cf" d="M3 4h1v1h1v1h1v1H5v1H4v1H3V7h1V6H3zM7 8h5v1H7z" />
    </>
  ),
  branch: (
    <>
      <path fill="#bb9afa" d="M1 1h5v5H4v5h2v5H1v-5h1V6H1zM10 2h5v5h-2v3h-1v1H7v2l-3-3 3-3v2h4V7h-1z" />
      <path fill="#ffdb9b" d="M2 2h3v3H2zM2 12h3v3H2zM11 3h3v3h-3z" />
    </>
  ),
  storefront: (
    <>
      <path fill="#a37ce3" d="M2 6h12v9H2z" />
      <path fill="#ffdfab" d="M3 7h10v7H3z" />
      <path fill="#38295e" d="M4 9h3v6H4zM8 9h4v3H8z" />
      <path fill="#82dfde" d="M8 9h3v2H8zM4 9h2v3H4z" />
      <path fill="#b44268" d="M2 2h12v2h1v2h1v2H0V6h1V4h1z" />
      <path fill="#ff825d" d="M2 1h12v2h1v2h1v2H0V5h1V3h1z" />
      <path fill="#fff1c4" d="M4 1h2v4H5v2H3V4h1zM10 1h2v3h1v3h-2V5h-1zM7 5h2v2H7z" />
    </>
  ),
  checkout: (
    <>
      <path fill="#88ddff" d="M0 1h4v2h12v4h-1v2h-1v2H5v1h9v1H3v-3h1V8H3V6H2V3H0z" />
      <path fill="#3864c4" d="M5 5h9v2h-1v2H6V7H5z" />
      <path fill="#55b8ef" d="M7 5h1v4H7zM10 5h1v4h-1z" />
      <path fill="#ffdaa2" d="M4 14h3v2H4zM11 14h3v2h-3zM0 1h3v2H0z" />
    </>
  ),
  payments: (
    <>
      <path fill="#be6f38" d="M1 4h14v1h1v8h-1v1H1v-1H0V5h1z" />
      <path fill="#ffce68" d="M1 3h14v1h1v7h-1v1H1v-1H0V4h1z" />
      <path fill="#ffe6a7" d="M1 3h9L1 12V11H0V4h1z" />
      <path fill="#483361" d="M0 5h16v2H0zM2 9h4v1H2z" />
      <path fill="#fff4cd" d="M12 0h1v2h2v1h-2v2h-1V3h-2V2h2z" />
    </>
  ),
  redis: (
    <>
      {[1, 6, 11].map((y) => (
        <g key={y} transform={'translate(0 ' + y + ')'}>
          <path fill="#784471" d="M2 1h12v4H2z" />
          <path fill="#ff758c" d="M2 0h12v1h1v2h-1v1H2V3H1V1h1z" />
          <path fill="#ffd0be" d="M2 0h12v1H2zM3 2h2v1H3z" />
          <path fill="#903557" d="M9 2h4v1H9z" />
        </g>
      ))}
    </>
  ),
  catalog: (
    <>
      <path fill="#6954bc" d="M2 2h12v1h1v12H2v-1H1V3h1z" />
      <path fill="#f9d9c0" d="M3 11h11v3H3z" />
      <path fill="#b096ff" d="M3 1h12v10H3v1H1V3h1V2h1z" />
      <path fill="#7658ca" d="M3 2h1v9H3zM6 4h6v1H6zM6 6h4v1H6z" />
      <path fill="#ff745a" d="M10 12h2v4h-2z" />
    </>
  ),
  inventory: (
    <>
      <path fill="#489590" d="M1 5h14v10H1z" />
      <path fill="#93ead4" d="M3 2h10v2h1v1h1v1H1V5h1V4h1z" />
      <path fill="#63c4b4" d="M1 6h13v8H1z" />
      <path fill="#fff0b2" d="M7 2h2v3h1v4H6V5h1zM3 11h4v2H3z" />
      <path fill="#327c80" d="M1 6h14v1H1z" />
    </>
  ),
  shield: (
    <>
      <path fill="#acf0df" d="M6 0h4v1h3v1h2v7h-1v2h-2v2h-2v2H6v-2H4v-2H2V9H1V2h2V1h3z" />
      <path fill="#329988" d="M6 2h4v1h3v6h-2v2H9v2H7v-2H5V9H3V3h3z" />
      <path fill="#fffad5" d="M10 5h2v2h-2v2H8v1H6V8H5V6h2v1h1V6h2z" />
    </>
  ),
};
export function PixelIcon({ name }: { name: keyof typeof art }) {
  return (
    <svg viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      {art[name]}
    </svg>
  );
}
