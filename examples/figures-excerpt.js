// Fills the page's figure; README.md's showcase shows only the format region, leaving this scaffolding out
const figure = document.getElementById('figure');
const value = 1234567.891;

// #region format
// Splits a number into its parts: the separators (group and decimal) in <b>, the decimals in <i>
for (const part of new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).formatToParts(value)) {
  const tag = part.type === 'group' || part.type === 'decimal' ? 'b' : part.type === 'fraction' ? 'i' : null;
  const element = tag ? document.createElement(tag) : document.createTextNode('');
  element.textContent = part.value;
  figure.append(element);
}
// #endregion
