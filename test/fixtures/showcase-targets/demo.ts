// Lowered for the root's targets: `??` for package.json's JavaScript targets, light-dark() in every kind of CSS for showroom.json's CSS targets
import './theme.css';
import inline from './inline.css?inline';
import styles from './card.module.css';

const root = document.getElementById('root')!;
root.className = `theme ${styles.card}`;
root.textContent = document.body.dataset.label ?? 'targets';
const style = document.createElement('style');
style.textContent = inline;
document.head.append(style);
