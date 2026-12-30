const PATHS: Record<string, string> = {
  select: "M5 3l14 7-6 2-2 6z",
  hand: "M8 12V5.5a1.5 1.5 0 013 0V11M11 10V4.5a1.5 1.5 0 013 0V11M14 6.5a1.5 1.5 0 013 0V13c0 5-2.5 8-6 8-3 0-4.2-1.5-7-6.5-.8-1.6 1.2-2.700 2.5-1.200L8 15V8",
  draw: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  magic: "M4 20L15 9M15 4v3M20 9h-3M18.500 5.500l-2 2M9 4l.8 2.2L12 7l-2.200.8L9 10l-.8-2.200L6 7l2.200-.8z",
  highlight: "M9 14l-3 3v3h5l2-2M9 14l7-9 5 4-8 9zM4 22h16",
  eraser: "M8 20l-5-5L14 4l7 7-9 9zM8 9l7 7M8 20h13",
  rectangle: "M4 6h16v12H4z",
  ellipse: "M12 5c5 0 9 3.100 9 7s-4 7-9 7-9-3.100-9-7 4-7 9-7z",
  diamond: "M12 3l9 9-9 9-9-9z",
  triangle: "M12 4l9 16H3z",
  star: "M12 3l2.700 5.700 6.300.8-4.600 4.300 1.200 6.200-5.600-3.100L6.400 20l1.200-6.200L3 9.500l6.300-.8z",
  hexagon: "M7 4h10l5 8-5 8H7l-5-8z",
  line: "M5 19L19 5",
  arrow: "M5 19L19 5M10 5h9v9",
  text: "M5 6V4h14v2M12 4v16M9 20h6",
  sticky: "M4 4h16v11l-5 5H4zM15 20v-5h5",
  frame: "M7 3v18M17 3v18M3 7h18M3 17h18",
  stamp: "M12 3a9 9 0 100 18 9 9 0 000-18zM8 14c2 3 6 3 8 0M9 9h.01M15 9h.01",
  laser: "M12 12h.01M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.500 2.500M15.500 15.500L18 18M18 6l-2.500 2.500M8.500 15.500L6 18",
  image: "M4 4h16v16H4zM4 17l5-5 4 4 3-3 4 4M15 8.500h.01",
  undo: "M9 6L4 11l5 5M4 11h10a6 6 0 010 12",
  redo: "M15 6l5 5-5 5M20 11H10a6 6 0 000 12",
  menu: "M4 6h16M4 12h16M4 18h16",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5",
  play: "M7 4l13 8-13 8z",
  clock: "M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v5l3 2M9 2h6",
  history: "M4 12a8 8 0 108-8 8 8 0 00-7 4M5 4v4h4M12 8v5l3 2",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  users: "M9 11a3.500 3.500 0 100-7 3.500 3.500 0 000 7zM3 20c0-3.500 2.500-6 6-6s6 2.500 6 6M16 4.500a3.500 3.500 0 010 6M18 14.500c2 .8 3 2.800 3 5.500",
  sun: "M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.500 1.500M17.500 17.500L19 19M19 5l-1.500 1.500M6.500 17.500L5 19",
  moon: "M20 14A8 8 0 0110 4a8 8 0 1010 10z",
  layers: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5",
  map: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15",
  help: "M9 9a3 3 0 115 2.200c-1.200.9-2 1.400-2 2.800M12 18h.01",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 016 0v3",
  unlock: "M6 11h12v9H6zM9 11V8a3 3 0 015.800-1",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
};

export default function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
