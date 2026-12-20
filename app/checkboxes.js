// Native checkbox activation differs between TV engines. The remote focuses
// ordinary buttons; hidden inputs retain the existing filters and preferences.
function syncCheckboxControl(input) {
  const control = document.querySelector('[data-checkbox-id="' + input.id + '"]');
  if (!control) return;
  control.setAttribute('aria-checked', String(input.checked));
  control.disabled = input.disabled;
}

// Select all / Select none below every list of choices.
const LIST_SECTIONS = ['sources', 'types', 'periods', 'departments'];

function setListChecked(section, checked) {
  section.querySelectorAll('input[type="checkbox"]').forEach(input => {
    if (input.disabled || input.checked === checked) return;
    input.checked = checked;
    syncCheckboxControl(input);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function addListButtons() {
  LIST_SECTIONS.forEach(id => {
    const section = document.getElementById(id);
    if (!section || section.querySelector('.list-actions')) return;
    const actions = document.createElement('div');
    actions.className = 'control-buttons list-actions';
    [['list.selectAll', true], ['list.selectNone', false]].forEach(([key, checked]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = id + (checked ? 'SelectAll' : 'SelectNone');
      button.dataset.i18n = key;
      button.textContent = t(key);
      button.addEventListener('click', () => setListChecked(section, checked));
      actions.appendChild(button);
    });
    section.appendChild(actions);
  });
}

function initCheckboxControls() {
  addListButtons();
  menu.querySelectorAll('input[type="checkbox"]').forEach(input => {
    const label = input.closest('label');
    if (!label) return;
    const control = document.createElement('button');
    control.type = 'button';
    control.className = 'checkbox-control';
    control.dataset.checkboxId = input.id;
    control.setAttribute('role', 'checkbox');
    const mark = document.createElement('span');
    mark.className = 'checkbox-mark';
    mark.setAttribute('aria-hidden', 'true');
    control.appendChild(mark);
    Array.from(label.childNodes).forEach(node => { if (node !== input) control.appendChild(node); });
    input.hidden = true;
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    label.replaceWith(control);
    control.after(input);
    control.addEventListener('click', () => {
      if (input.disabled) return;
      input.checked = !input.checked;
      syncCheckboxControl(input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    input.addEventListener('change', () => syncCheckboxControl(input));
    syncCheckboxControl(input);
  });
}
