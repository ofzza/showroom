// Declares the CSS Vite bundles and TypeScript doesn't know of: a stylesheet, a CSS module, and CSS as a string
declare module '*theme.css';
declare module '*.module.css' {
  const classes: Record<string, string>;
  export default classes;
}
declare module '*.css?inline' {
  const css: string;
  export default css;
}
