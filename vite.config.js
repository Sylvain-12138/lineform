import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { defineConfig } from 'vite';

const virtualId = 'virtual:lineform-preset-images';
const resolvedId = `\0${virtualId}`;
const extensions = new Map([
  ['.png', ['png', 'image/png']],
  ['.jpg', ['jpeg', 'image/jpeg']],
  ['.jpeg', ['jpeg', 'image/jpeg']],
  ['.webp', ['webp', 'image/webp']],
]);

async function rasterFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const files = await Promise.all(entries.map((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return rasterFiles(path);
    return entry.isFile() && extensions.has(extname(entry.name).toLowerCase()) ? [path] : [];
  }));
  return files.flat().sort();
}

async function readPreset(file, directory) {
  const filename = relative(directory, file).split(sep).join('/');
  const extension = extname(file).toLowerCase();
  const [format, mime] = extensions.get(extension);
  try {
    const source = await readFile(file);
    const raster = sharp(source);
    const info = await raster.metadata();
    if (info.format !== format) throw new Error('the file type does not match its extension');
    const { width, height } = info.autoOrient ?? info;
    let transparent = false;
    let alphaBounds = { x: 0, y: 0, w: width, h: height };
    if (info.hasAlpha) {
      const { data, info: decoded } = await raster.clone().autoOrient().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let left = decoded.width;
      let top = decoded.height;
      let right = -1;
      let bottom = -1;
      for (let y = 0; y < decoded.height; y++) {
        for (let x = 0, offset = y * decoded.width * 4 + 3; x < decoded.width; x++, offset += 4) {
          const alpha = data[offset];
          transparent ||= alpha !== 255;
          if (alpha) {
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = y;
          }
        }
      }
      alphaBounds = right < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
    }
    const preview = await raster.autoOrient().resize(240, 240, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
    const token = createHash('sha256').update(filename).update('\0').update(source).digest('hex').slice(0, 24);
    const path = `presets/images/${token}${extension}`;
    const thumbnail = `presets/images/${token}-preview.webp`;
    return {
      manifest: {
        id: `preset:${filename}`,
        name: basename(file, extname(file)),
        width,
        height,
        category: transparent ? 'transparent' : 'opaque',
        alphaBounds,
        path,
        thumbnail,
      },
      files: [
        { path, mime, source },
        { path: thumbnail, mime: 'image/webp', source: preview },
      ],
    };
  } catch (error) {
    throw new Error(`Could not read preset image ${filename}: ${error.message}`, { cause: error });
  }
}

function presetImages() {
  let config;
  let directory;
  let scanned;

  function catalog() {
    return scanned ??= (async () => {
      const entries = [];
      for (const file of await rasterFiles(directory)) entries.push(await readPreset(file, directory));
      return {
        entries,
        files: new Map(entries.flatMap((entry) => entry.files.map((file) => [file.path, file]))),
      };
    })();
  }

  return {
    name: 'lineform-preset-images',
    configResolved(settings) {
      config = settings;
      directory = resolve(config.root, 'assets/presets/images');
    },
    resolveId(id) {
      return id === virtualId ? resolvedId : undefined;
    },
    async load(id) {
      if (id !== resolvedId) return undefined;
      const { entries, files } = await catalog();
      if (config.command === 'build') {
        for (const file of files.values()) {
          this.emitFile({ type: 'asset', fileName: file.path, source: file.source });
        }
      }
      return `export default [${entries.map(({ manifest }) => {
        const { path, thumbnail, ...metadata } = manifest;
        const url = (file) => `new URL(${JSON.stringify(`${config.base}${file}`)}, document.baseURI).href`;
        return `{...${JSON.stringify(metadata)},path:${url(path)},thumbnail:${url(thumbnail)}}`;
      }).join(',')}];`;
    },
    configureServer(server) {
      const base = new URL(config.base, 'http://localhost').pathname;
      const mount = `${base}presets/images/`;
      server.watcher.add(directory);
      server.watcher.on('all', (event, path) => {
        if (!['add', 'change', 'unlink'].includes(event) || !resolve(path).startsWith(directory + sep) ||
            !extensions.has(extname(path).toLowerCase())) return;
        scanned = undefined;
        const module = server.moduleGraph.getModuleById(resolvedId);
        if (module) server.moduleGraph.invalidateModule(module);
      });
      server.middlewares.use(async (request, response, next) => {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
        if (!['GET', 'HEAD'].includes(request.method) || !pathname.startsWith(mount)) return next();
        try {
          const file = (await catalog()).files.get(`presets/images/${pathname.slice(mount.length)}`);
          if (!file) {
            response.statusCode = 404;
            return response.end();
          }
          response.setHeader('Content-Type', file.mime);
          response.setHeader('Content-Length', file.source.length);
          response.end(request.method === 'HEAD' ? undefined : file.source);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({ plugins: [presetImages()] });
