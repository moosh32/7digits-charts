import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

function copyOgPreview() {
    return {
        name: 'copy-og-preview',
        writeBundle(options) {
            const src = path.resolve(process.cwd(), 'public/og-preview.png');
            const outDir = options.dir || path.resolve(process.cwd(), 'dist');
            if (fs.existsSync(src)) {
                fs.mkdirSync(outDir, { recursive: true });
                fs.copyFileSync(src, path.join(outDir, 'og-preview.png'));
            }
        },
    };
}

export default defineConfig({
    root: 'public',
    plugins: [copyOgPreview()],
    build: { outDir: '../dist', emptyOutDir: true },
    server: { proxy: { '/api': 'http://localhost:3000' } },
});
