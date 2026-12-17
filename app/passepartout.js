// Mat colors and frame styles. Names are translated through i18n.js (color.N, style.<name>).
const matColors = ['#e3e0d3', '#cdc4a2', '#7b8579', '#45414a', '#d6d5d9', '#ffffff', '#000000', '#d0d0ff', '#ffe0e0'];
const styles = ['klassisch', 'modern', 'smart', 'crop', 'cropMax', 'none', 'cropMaxBorderless'];
let colorIndex = 0;
let styleIndex = 0;

function updatePassepartoutStyle() {
  passepartout.style.display = 'flex';
  passepartout.className = 'passepartout';
  const style = styles[styleIndex];
  if (style === 'modern') passepartout.classList.add('modern');
  else if (style === 'crop') passepartout.classList.add('crop');
  else if (style === 'cropMax') passepartout.classList.add('cropMax');
  else if (style === 'cropMaxBorderless') passepartout.classList.add('cropMax', 'borderless');
  else if (style === 'none') passepartout.classList.add('none');
  else passepartout.classList.add('contain');
  document.getElementById('styleLabel').textContent = t('style.' + style);
}

// Option "random mat color for every picture": any color except the current one.
function randomMatColorEnabled() {
  const input = document.getElementById('randomMatColor');
  return !!(input && input.checked);
}

function pickRandomMatColor() {
  const choices = matColors.map((color, index) => index).filter(index => index !== colorIndex);
  colorIndex = choices[Math.floor(Math.random() * choices.length)];
  setPassepartout(colorIndex);
}

function setPassepartout(index) {
  const color = matColors[index];
  passepartout.style.background = color;
  document.body.style.background = color;
  frame.style.background = color;
  document.getElementById('colorLabel').textContent = t('color.' + index);
}

onLanguageChange(() => { setPassepartout(colorIndex); updatePassepartoutStyle(); });
