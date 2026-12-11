import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import {defineConfig, loadEnv, type HtmlTagDescriptor, type Plugin} from 'vite';

export default defineConfig(({mode}) => {
  const env = loadEnv(mode, '.', '');

  /**
   * All builds (OD-5 spec D1): inject the PWA manifest link and
   * service-worker registration into index.html. The app must load on a
   * hotspot with no internet, so the offline shell is no longer gated
   * behind VITE_DEMO_MODE. AI endpoints stay uncached (public/sw.js).
   */
  const offlinePwaHtml = (_html: string, ctx: {path: string}): HtmlTagDescriptor[] => {
    // Argus 911 Access installs as its own app, scoped to /911/.
    const manifest = ctx.path.startsWith('/911/') ? '/911/manifest.webmanifest' : '/manifest.webmanifest';
    return [
      {tag: 'link', attrs: {rel: 'manifest', href: manifest}},
      {
        tag: 'script',
        attrs: {type: 'module'},
        children: `\n  if ('serviceWorker' in navigator) {\n    window.addEventListener('load', () => {\n      navigator.serviceWorker.register('/sw.js').catch(() => {});\n    });\n  }\n`,
      },
    ];
  };

  const offlinePwaPlugin: Plugin = {
    name: 'offline-pwa-html',
    apply: 'build',
    transformIndexHtml: offlinePwaHtml,
  };

  /**
   * Rewrites the `/* @precache *​/` marker in dist/sw.js with the built
   * asset list so the app shell precaches on first visit (OD-5 spec 6.2).
   * Marker intentionally split so this file never matches itself.
   */
  const swPrecachePlugin: Plugin = {
    name: 'sw-precache-manifest',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve(__dirname, 'dist');
      const swPath = path.join(dist, 'sw.js');
      if (!fs.existsSync(swPath)) return;
      const urls: string[] = ['/index.html', '/manifest.webmanifest', '/911/index.html', '/911/manifest.webmanifest'];
      const collect = (dir: string): void => {
        for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) collect(full);
          else if (entry.isFile()) urls.push('/' + path.relative(dist, full).split(path.sep).join('/'));
        }
      };
      const assetsDir = path.join(dist, 'assets');
      if (fs.existsSync(assetsDir)) collect(assetsDir);
      const marker = '/* @precache */';
      const sw = fs.readFileSync(swPath, 'utf8');
      // Replace the marker TOGETHER with its placeholder array, so the
      // generated list does not concatenate onto the literal.
      const pattern = /\/\* @precache \*\/\s*\[[^\]]*\]/;
      if (!pattern.test(sw)) {
        throw new Error('sw-precache-manifest: @precache marker missing from dist/sw.js');
      }
      fs.writeFileSync(swPath, sw.replace(pattern, marker + ' ' + JSON.stringify(urls)));
    },
  };

  return {
    plugins: [react(), tailwindcss(), offlinePwaPlugin, swPrecachePlugin],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
      'process.env.NVIDIA_API_KEY': JSON.stringify(env.NVIDIA_API_KEY),
      'process.env.NVIDIA_NIM_MODEL': JSON.stringify(env.NVIDIA_NIM_MODEL),
    },
    build: {
      rollupOptions: {
        // Two pages: the U1 Field responder app at / and Argus 911 Access (NYC) at /911/.
        input: {
          main: path.resolve(__dirname, 'index.html'),
          nyc911: path.resolve(__dirname, '911/index.html'),
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
