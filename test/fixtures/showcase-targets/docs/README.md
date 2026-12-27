# Nested targets

A `.browserslistrc` in this folder wins over `showroom.json`, and leaves `??` and `light-dark()` as written:

```ts showcase=ts
import '../theme.css';

document.getElementById('root')!.textContent = document.body.dataset.label ?? 'nested';
```
