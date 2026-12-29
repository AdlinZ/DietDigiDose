// Bind React's CommonJS exports once, so production chunks share direct ESM
// calls instead of repeating the interop wrapper at every JSX call site.
import * as runtime from 'react/jsx-runtime';

export const { jsx, jsxs, Fragment } = runtime;
