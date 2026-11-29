// Sucrase compiles JSX and TypeScript to plain JavaScript inside the sandbox.
import { transform } from 'sucrase';
globalThis.__mayflySucrase = { transform };
