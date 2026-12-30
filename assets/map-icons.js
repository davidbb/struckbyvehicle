// Marker colours and symbols shared by the map and its legend.
// Symbols are Material Icons paths (Apache 2.0), 24x24 viewBox.

export const SEVERITY_COLORS = {
  killed: '#7f0000',
  serious: '#d32f2f',
  injured: '#ef6c00',
  unknown: '#616161',
};

export const SEVERITY_LEGEND = {
  killed: 'Killed',
  serious: 'Serious injuries',
  injured: 'Injured',
  unknown: 'Outcome not reported',
};

export const MODE_LEGEND = {
  pedestrian: 'Pedestrian',
  cyclist: 'Cyclist',
  e_bike: 'E-bike rider',
  micromobility: 'E-scooter or moped rider',
  mobility_device: 'Mobility device user',
  unknown: 'Not reported',
};

export const MODE_PATHS = {
  // directions_walk
  pedestrian: ['M13.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM9.8 8.9 7 23h2.1l1.8-8 2.1 2v6h2v-7.5l-2.1-2 .6-3C14.8 12 16.8 13 19 13v-2c-1.9 0-3.5-1-4.3-2.4l-1-1.6c-.4-.6-1-1-1.7-1-.3 0-.5.1-.8.1L6 8.3V13h2V9.6l1.8-.7'],
  // directions_bike
  cyclist: ['M15.5 5.5c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zM5 12c-2.8 0-5 2.2-5 5s2.2 5 5 5 5-2.2 5-5-2.2-5-5-5zm0 8.5c-1.9 0-3.5-1.6-3.5-3.5s1.6-3.5 3.5-3.5 3.5 1.6 3.5 3.5-1.6 3.5-3.5 3.5zm5.8-10 2.4-2.4.8.8c1.3 1.3 3 2.1 5.1 2.1V9c-1.5 0-2.7-.6-3.6-1.5l-1.9-1.9c-.5-.4-1-.6-1.6-.6s-1.1.2-1.4.6L7.8 8.4c-.4.4-.6.9-.6 1.4 0 .6.2 1.1.6 1.4L11 14v5h2v-6.2l-2.2-2.3zM19 12c-2.8 0-5 2.2-5 5s2.2 5 5 5 5-2.2 5-5-2.2-5-5-5zm0 8.5c-1.9 0-3.5-1.6-3.5-3.5s1.6-3.5 3.5-3.5 3.5 1.6 3.5 3.5-1.6 3.5-3.5 3.5z'],
  // electric_bike
  e_bike: ['M19 7h-.82l-1.7-4.68A2.008 2.008 0 0 0 14.6 1H12v2h2.6l1.46 4h-4.81l-.36-1H12V4H7v2h1.75l1.82 5H9.9c-.44-2.23-2.31-3.88-4.65-3.99C2.45 6.87 0 9.2 0 12c0 2.8 2.2 5 5 5 2.46 0 4.45-1.69 4.9-4h4.2c.44 2.23 2.31 3.88 4.65 3.99 2.8.13 5.25-2.19 5.25-5.01 0-2.8-2.2-4.98-5-4.98zM7.82 13c-.4 1.17-1.49 2-2.82 2-1.68 0-3-1.32-3-3s1.32-3 3-3c1.33 0 2.42.83 2.82 2H5v2h2.82zm6.28-2h-1.4l-.73-2H15c-.44.58-.76 1.25-.9 2zm4.9 4c-1.68 0-3-1.32-3-3 0-.93.41-1.73 1.05-2.28l.96 2.64 1.88-.68-.97-2.67c.03 0 .06-.01.09-.01 1.68 0 3 1.32 3 3s-1.33 3-3.01 3z', 'M11 20H7l6 3v-2h4l-6-3z'],
  // electric_scooter
  micromobility: [
    'M7.82 16H15v-1c0-2.21 1.79-4 4-4h.74l-1.9-8.44A2.009 2.009 0 0 0 15.89 1H12v2h3.89l1.4 6.25h-.01A6.008 6.008 0 0 0 13.09 14H7.82a2.996 2.996 0 0 0-3.42-1.94c-1.18.23-2.13 1.2-2.35 2.38A3.002 3.002 0 0 0 5 18c1.3 0 2.4-.84 2.82-2zM5 16c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1z',
    'M19 12c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3zm0 4c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-8 4H7l6 3v-2h4l-6-3z',
  ],
  // accessible (its head circle written as a path)
  mobility_device: [
    'M10 4a2 2 0 1 0 4 0a2 2 0 1 0-4 0z',
    'M19 13v-2c-1.54.02-3.09-.75-4.07-1.83l-1.29-1.43c-.17-.19-.38-.34-.61-.45-.01 0-.01-.01-.02-.01H13c-.35-.2-.75-.3-1.19-.26C10.76 7.11 10 8.04 10 9.09V15c0 1.1.9 2 2 2h5v5h2v-5.5c0-1.1-.9-2-2-2h-3v-3.45c1.29 1.07 3.25 1.94 5 1.95zm-6.17 5c-.41 1.16-1.52 2-2.83 2-1.66 0-3-1.34-3-3 0-1.31.84-2.41 2-2.83V12.1a5 5 0 1 0 5.9 5.9h-2.07z',
  ],
  // question_mark
  unknown: ['M11.07 12.85c.77-1.39 2.25-2.21 3.11-3.44.91-1.29.4-3.7-2.18-3.7-1.69 0-2.52 1.28-2.87 2.34L6.54 6.96C7.25 4.83 9.18 3 11.99 3c2.35 0 3.96 1.07 4.78 2.41.7 1.15 1.11 3.3.03 4.9-1.2 1.77-2.35 2.31-2.97 3.45-.25.46-.35.76-.35 2.24h-2.89c-.01-.78-.13-2.05.48-3.15zM14 20c0 1.1-.9 2-2 2s-2-.9-2-2 .9-2 2-2 2 .9 2 2z'],
};

export const MARKER_SIZE = 28; // CSS pixels

/** Inline SVG of the mode symbol alone, in the text colour, for the mode legend. */
export function symbolSvg(mode, size = 20) {
  const paths = (MODE_PATHS[mode] || MODE_PATHS.unknown).map((d) => `<path d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">`
    + `<g fill="currentColor">${paths}</g></svg>`;
}

/**
 * Marker image drawn on a canvas, as MapLibre's addImage expects. An unverified
 * report is hollow: a white disc with a dashed ring and symbol in the outcome colour.
 */
export function markerImageData(mode, severity, pixelRatio = 2, unverified = false) {
  const px = MARKER_SIZE * pixelRatio;
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  ctx.scale(pixelRatio, pixelRatio);
  const color = SEVERITY_COLORS[severity] || SEVERITY_COLORS.unknown;
  ctx.beginPath();
  ctx.arc(14, 14, 12.5, 0, Math.PI * 2);
  ctx.fillStyle = unverified ? '#fff' : color;
  ctx.fill();
  if (unverified) {
    ctx.beginPath();
    ctx.arc(14, 14, 11.5, 0, Math.PI * 2);
    ctx.lineWidth = 2.5;
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
  ctx.translate(6, 6);
  ctx.scale(16 / 24, 16 / 24);
  ctx.fillStyle = unverified ? color : '#fff';
  for (const d of MODE_PATHS[mode] || MODE_PATHS.unknown) ctx.fill(new Path2D(d));
  return ctx.getImageData(0, 0, px, px);
}
