import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const size = 256;
const supersample = 3;
const shapes = [];

function circle(x, y, r, fill) {
  shapes.push({
    fill,
    svg: `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`,
    covers: (px, py) => (px - x) ** 2 + (py - y) ** 2 <= r ** 2
  });
}

function polygon(points, fill) {
  shapes.push({
    fill,
    svg: `<polygon points="${points.map(point => point.join(",")).join(" ")}" fill="${fill}"/>`,
    covers(x, y) {
      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[j];
        if ((y1 > y) !== (y2 > y) && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) inside = !inside;
      }
      return inside;
    }
  });
}

// Dusk, a warm sun and a geometric pelican skimming the water.
circle(128, 128, 118, "#0d1328");
circle(128, 128, 111, "#293654");
circle(128, 128, 107, "#151e38");
circle(122, 110, 56, "#ff865d");
polygon([[39, 163], [89, 163], [80, 170], [45, 170]], "#f6ae7d");
polygon([[150, 173], [217, 173], [212, 180], [141, 180]], "#6ed4ce");
polygon([[80, 191], [168, 191], [158, 200], [91, 200]], "#6ed4ce");
polygon([[32, 118], [79, 136], [110, 128], [136, 111], [142, 94], [153, 86],
  [172, 87], [183, 96], [174, 112], [151, 147], [129, 163], [103, 165], [78, 153]], "#fff2d8");
polygon([[32, 118], [81, 128], [126, 141], [103, 153], [81, 148]], "#bfd8e0");
polygon([[174, 99], [222, 113], [201, 123], [166, 117]], "#fbb054");
polygon([[166, 117], [201, 123], [177, 134], [156, 136]], "#d95e51");
circle(166, 96, 3.5, "#151e38");

function rasterize() {
  const rowSize = 1 + size * 4; // PNG filter byte followed by RGBA pixels.
  const rows = Buffer.alloc(size * rowSize);
  const samples = supersample ** 2;
  const layers = [...shapes].reverse().map(shape => ({ ...shape, rgb: Buffer.from(shape.fill.slice(1), "hex") }));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let coverage = 0;
      const rgb = [0, 0, 0];
      for (let sy = 0; sy < supersample; sy++) {
        for (let sx = 0; sx < supersample; sx++) {
          const layer = layers.find(shape => shape.covers(x + (sx + 0.5) / supersample, y + (sy + 0.5) / supersample));
          if (!layer) continue;
          coverage++;
          for (let i = 0; i < 3; i++) rgb[i] += layer.rgb[i];
        }
      }
      const offset = y * rowSize + 1 + x * 4;
      if (coverage) for (let i = 0; i < 3; i++) rows[offset + i] = Math.round(rgb[i] / coverage);
      rows[offset + 3] = Math.round(255 * coverage / samples);
    }
  }
  return rows;
}

function chunk(type, data) {
  const name = Buffer.from(type, "ascii");
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  name.copy(result, 4);
  data.copy(result, 8);
  let crc = 0xffffffff;
  for (const byte of result.subarray(4, -4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4);
  return result;
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; // Bits per channel.
ihdr[9] = 6; // RGBA.
const png = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rasterize())), chunk("IEND", Buffer.alloc(0))
]);

const icoHeader = Buffer.alloc(22);
icoHeader.writeUInt16LE(1, 2); // ICO, not CUR.
icoHeader.writeUInt16LE(1, 4); // One image. Zero width/height bytes denote 256 × 256.
icoHeader.writeUInt16LE(1, 10); // Color planes.
icoHeader.writeUInt16LE(32, 12); // Bits per pixel.
icoHeader.writeUInt32LE(png.length, 14);
icoHeader.writeUInt32LE(icoHeader.length, 18);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">\n${shapes.map(shape => `  ${shape.svg}`).join("\n")}\n</svg>\n`;
writeFileSync(new URL("icon.svg", import.meta.url), svg);
writeFileSync(new URL("icon.png", import.meta.url), png);
writeFileSync(new URL("icon.ico", import.meta.url), Buffer.concat([icoHeader, png]));
