// Background thread for reading screenshots.
import { readGray } from './omr.js';

onmessage = (e) => {
  const { gray, w, h, ctx } = e.data;
  try {
    const { bars, boxes } = readGray(gray, w, h, ctx);
    postMessage({ bars, boxes, ctx });
  } catch (err) { postMessage({ error: `The page could not be read (${err.message}).` }); }
};
