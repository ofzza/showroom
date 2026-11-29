// A script the page loads
// #region setup
const out = document.getElementById('out');
out.textContent = 'Ready';
// #endregion

// #region theme: helpers
function paint(color) {
  out.style.color = color;
}
// #endregion
paint('teal');
