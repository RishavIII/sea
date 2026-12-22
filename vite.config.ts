import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The build is one HTML file with everything inside, so it can be sent to anyone.
export default defineConfig({ plugins: [viteSingleFile()] });
