import { t } from './i18n.js'
import { structure, structuredField, itemLinks, linkKey, editableField, addField, editField, removeField, moveField } from './fields.js'

export function fieldEditor(root, fields, items = [], currentId) {
  const targets = itemLinks(items, currentId)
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
      const input = row.querySelector('[data-value]')
      try {
        if (row.dataset.meta) {
          const kind = row.dataset.meta
          const value = input.value.trim()
          if (kind === 'related' && !targets.get(value)) throw RangeError()
          next = editField(next, i, structuredField(kind, value))
        } else {
          const type = Number(row.querySelector('select').value)
          const value = type === 2 ? input.checked : input.value
          next = editField(next, i, { type, name: row.querySelector('[data-name]').value, value })
          if (structure(next[i])) throw RangeError()
        }
      } catch {
        error.textContent = t(row.dataset.meta === 'related' ? 'relatedChoose' : 'fieldError')
        error.hidden = false
        root.open = true
        const invalid = row.querySelector('[data-name]') || input
        invalid.focus()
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
      const meta = structure(field)
      if (meta?.kind === 'anchor') {
        row.hidden = true
        return
      }
      row.oninput = () => { row.dataset.changed = 'true' }
      if (meta) {
        row.dataset.meta = meta.kind
        const isSection = meta.kind === 'section'
        const label = document.createElement('label')
        label.append(t(isSection ? 'fieldSection' : 'fieldRelated'))
        const input = control(isSection ? 'input' : 'select', isSection ? 'fieldSection' : 'fieldRelated')
        input.dataset.value = ''
        if (isSection) {
          input.maxLength = 120
          input.value = meta.value
        } else {
          const caption = item =>
            [item.name, item.login?.username, item.id.slice(0,8)].filter(Boolean).join(' · ')
          const selected = targets.get(meta.value)
          input.add(new Option(selected ? caption(selected) : t('relatedMissing'),meta.value))
          input.onfocus = () => {
            input.onfocus = null
            for (const [key,target] of targets) {
              if (target && target !== selected && key === linkKey(target))
                input.add(new Option(caption(target),key))
            }
          }
          input.value = meta.value
        }
        label.append(input)
        row.append(label)
      } else {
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
        row.append(name, type, value)
      }
      const neighbor = delta => {
        let i = index + delta
        while (structure(draft[i])?.kind === 'anchor') i += delta
        return i
      }
      const move = (delta) => () => {
        if (!collect()) return
        const destination = neighbor(delta)
        for (let i = index; i !== destination; i += delta) draft = moveField(draft, i, delta)
        render()
        list.children[destination].querySelector('input,select')?.focus()
      }
      const actions = document.createElement('div')
      actions.className = 'fieldActions'
      actions.append(button('fieldUp', move(-1), !editableField(draft[neighbor(-1)])),
        button('fieldDown', move(1), !editableField(draft[neighbor(1)])),
        button('fieldRemove', () => {
          if (!collect(index)) return
          draft = removeField(draft, index)
          render()
        }))
      row.append(actions)
    })
    add.disabled = draft.length >= 512
  }
  add.onclick = () => {
    if (!collect()) return
    const kind = root.querySelector('[data-kind]').value
    if (kind === 'section' || kind === 'related') {
      const target = kind === 'related' && [...targets.values()].find(item => item && targets.get(linkKey(item)) === item)
      if (kind === 'related' && !target) {
        error.textContent = t('relatedEmpty')
        error.hidden = false
        return
      }
      draft = addField(draft, structuredField(kind, kind === 'related' ? linkKey(target) : t('fieldSection')))
      render()
      const input = list.lastElementChild.querySelector('[data-value]')
      if (kind === 'related') {
        input.add(new Option(t('relatedChoose'),''),0)
        input.value = ''
        list.lastElementChild.dataset.changed = 'true'
      }
      input.focus()
      if (kind === 'section') input.select()
      return
    }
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
      targets.clear()
      draft = []
      list.replaceChildren()
      add.onclick = null
      root.open = false
      error.hidden = true
    },
  }
}
