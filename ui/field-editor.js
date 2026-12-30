import { t } from './i18n.js'
import { editableField, addField, editField, removeField, moveField } from './fields.js'

export function fieldEditor(root, fields) {
  let draft = fields || []
  const list = root.querySelector('[data-rows]')
  const error = root.querySelector('[role=alert]')
  const add = root.querySelector('[data-add]')
  const button = (text, action, disabled = false) => {
    const node = document.createElement('button')
    node.type = 'button'
    node.textContent = t(text)
    node.disabled = disabled
    node.onclick = action
    return node
  }
  const control = (tag, label) => {
    const node = document.createElement(tag)
    node.setAttribute('aria-label', t(label))
    node.autocomplete = 'off'
    node.spellcheck = false
    return node
  }
  function collect(skip = -1) {
    let next = draft
    for (const row of list.querySelectorAll('[data-index]')) {
      const i = Number(row.dataset.index)
      if (i === skip || !row.dataset.changed) continue
      const type = Number(row.querySelector('select').value)
      const input = row.querySelector('[data-value]')
      const value = type === 2 ? input.checked : input.value
      try {
        next = editField(next, i, { type, name: row.querySelector('[data-name]').value, value })
      } catch {
        error.hidden = false
        root.open = true
        row.querySelector('[data-name]').focus()
        return false
      }
    }
    draft = next
    error.hidden = true
    return true
  }
  function render() {
    list.replaceChildren()
    draft.forEach((field, index) => {
      const row = document.createElement('div')
      row.className = 'customRow'
      list.append(row)
      if (!editableField(field) || /[\r\n]/.test(field.name) || /[\r\n]/.test(field.value)) {
        row.textContent = (field?.name || t('custom')) + ' · ' + t('fieldPreserved')
        return
      }
      row.dataset.index = index
      const name = control('input', 'fieldName')
      name.dataset.name = ''
      name.placeholder = t('fieldName')
      name.value = field.name || ''
      const type = control('select', 'fieldType')
      for (const [i, label] of ['fieldText','fieldHidden','fieldBoolean'].entries())
        type.add(new Option(t(label), String(i)))
      type.value = String(field.type)
      // Changing the type of an existing field could silently disclose or discard its value.
      type.disabled = true
      const value = control('input', 'fieldValue')
      value.dataset.value = ''
      value.type = ['text', 'password', 'checkbox'][field.type]
      if (field.type === 2) value.checked = String(field.value) === 'true'
      else value.value = field.value || ''
      row.oninput = () => { row.dataset.changed = 'true' }
      const move = (delta) => () => {
        if (!collect()) return
        draft = moveField(draft, index, delta)
        render()
        list.children[index + delta].querySelector('input')?.focus()
      }
      const actions = document.createElement('div')
      actions.className = 'fieldActions'
      actions.append(button('fieldUp', move(-1), !index || !editableField(draft[index-1])),
        button('fieldDown', move(1), index === draft.length-1 || !editableField(draft[index+1])),
        button('fieldRemove', () => {
          if (!collect(index)) return
          draft = removeField(draft, index)
          render()
        }))
      row.append(name, type, value, actions)
    })
    add.disabled = draft.length >= 512
  }
  add.onclick = () => {
    if (!collect()) return
    const kind = root.querySelector('[data-kind]').value
    const type = kind === 'tag' ? 0 : Number(kind)
    draft = addField(draft, { name: kind === 'tag' ? 'KeyTomo Tag' : t('custom'), type, value: type === 2 ? false : '' })
    render()
    const input = list.lastElementChild.querySelector(kind === 'tag' ? '[data-value]' : '[data-name]')
    input.focus()
    input.select()
  }
  render()
  return {
    read() { return collect() ? draft : null },
    clear() {
      draft = []
      list.replaceChildren()
      add.onclick = null
      root.open = false
      error.hidden = true
    },
  }
}
