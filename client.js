window.__ModuleLoader__.load({
  id: '@local/dsh-safe-delete',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    // 复用官方共享组件库：官方设置页的按钮、输入框样式都来自这里
    const ui = require('@deepseek-ai/dsh-client-ui-primitives')
    const id = 'local-safe-delete'

    // 内置设置分区的 order：账户 -10、通用 0、模型 10、内置插件 15、Agent 预设 20。
    // 这里排在它们全部之后，避免盖过软件自带的设置页。
    const ORDER = 25

    const text = {
      zh: {
        title: '文件回收站',
        heading: '回收站位置',
        intro: '删除的文件会移到这里，不直接永久删除。',
        hint: '保存后，新删除的文件进入该位置；已有的条目仍留在原位置。留空恢复默认位置。',
        save: '保存',
        saving: '保存中…',
        saved: '已保存，之后删除的文件会进入新位置。',
        failed: '未能保存。请填写绝对路径后重试。',
        reset: '恢复默认',
        loading: '正在读取设置…',
        unavailable: '回收站设置暂不可用。',
        readonly: '当前配置不可写，无法在此修改。',
      },
      en: {
        title: 'File Recycle Bin',
        heading: 'Recycle bin location',
        intro: 'Deleted files move here instead of being removed permanently.',
        hint: 'After saving, new deletions go to this folder while existing items stay where they are. Leave empty to restore the default.',
        save: 'Save',
        saving: 'Saving…',
        saved: 'Saved. New deletions go to the new location.',
        failed: 'Could not save. Enter an absolute path and try again.',
        reset: 'Restore default',
        loading: 'Loading settings…',
        unavailable: 'Recycle bin settings are unavailable.',
        readonly: 'This configuration is read-only here.',
      },
    }

    // 度量取自官方设置分区（实测）：
    //   分区标题 h2 18px/600；分区说明 14px 三级色；
    //   行标签 14px/22px 常规字重；行说明 12px/18px 二级色；
    //   行之间 1px 分割线，无卡片包裹；输入框 32px 高、border-l4、radius-md。
    const CSS = `
.lsd-root{display:flex;flex-direction:column;box-sizing:border-box;width:100%;max-width:720px;color:var(--dsw-alias-label-primary)}
.lsd-title{margin:0;font-size:18px;font-weight:600;line-height:normal;color:var(--dsw-alias-label-primary)}
.lsd-intro{margin:6px 0 0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-tertiary)}
.lsd-row{display:flex;flex-direction:column;gap:10px;box-sizing:border-box;margin-top:16px;padding:16px 0;border-top:1px solid var(--dsw-alias-border-l2)}
.lsd-label{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}
.lsd-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.lsd-input{box-sizing:border-box;width:100%;height:32px;padding:0 10px;border:1px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);outline:none;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px}
.lsd-input::placeholder{color:var(--dsw-alias-label-dimmed)}
.lsd-input:focus-visible{border-color:var(--dsw-alias-state-business-primary);outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.lsd-input:disabled{opacity:.5;cursor:not-allowed}
.lsd-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}
.lsd-footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.lsd-actions{display:flex;align-items:center;gap:8px;margin-left:auto}
.lsd-note{margin:0;font-size:12px;line-height:18px;overflow-wrap:anywhere}
.lsd-note[data-tone=ok]{color:var(--dsw-alias-state-success-primary)}
.lsd-note[data-tone=error]{color:var(--dsw-alias-state-error-primary)}
`

    function useCss(ctx) {
      ctx.effect(() => {
        if (typeof document === 'undefined') return
        const tagId = '@local/dsh-safe-delete/client.css'
        if (document.querySelector('style[data-plugin-css=' + JSON.stringify(tagId) + ']') !== null) return
        const tag = document.createElement('style')
        tag.dataset.plugin = '@local/dsh-safe-delete'
        tag.dataset.pluginCss = tagId
        tag.textContent = CSS
        document.head.appendChild(tag)
      })
    }

    // 设置卡片：插件详情页与设置面板共用同一套结构与样式。
    function SettingsCard({ form, t, withTitle }) {
      const subscribe = React.useCallback(listener => form.subscribe(listener), [form])
      const snapshot = React.useSyncExternalStore(subscribe, () => form.getSnapshot())
      const [edit, setEdit] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const fieldId = React.useId()
      const hintId = fieldId + '-hint'
      const Button = ui.Button

      const heading = withTitle
        ? [
            h('h2', { key: 'title', className: 'lsd-title' }, t('title')),
            h('p', { key: 'intro', className: 'lsd-intro' }, t('intro')),
          ]
        : []

      if (snapshot.status !== 'ready') {
        return h('div', { className: 'lsd-root' }, heading,
          h('p', { className: 'lsd-hint', role: 'status' },
            t(snapshot.status === 'loading' ? 'loading' : 'unavailable')))
      }

      const value = snapshot.value.trashDir || ''
      const draft = edit === null ? value : edit.value
      const writable = snapshot.writable
      const dirty = draft.trim() !== value

      async function commit(nextValue) {
        if (busy || !writable) return
        setBusy(true)
        setNotice(null)
        try {
          const path = nextValue.trim()
          const op = path ? { op: 'set', path: ['trashDir'], value: path } : { op: 'unset', path: ['trashDir'] }
          const ok = await form.mutate([op], edit?.revision ?? snapshot.revision)
          if (ok) { setEdit(null); setNotice({ tone: 'ok', text: t('saved') }) }
          else {
            // 修订号冲突：保留用户输入，换用最新修订号后让用户重试
            setEdit({ value: draft, revision: form.getSnapshot().revision })
            setNotice({ tone: 'error', text: t('failed') })
          }
        } catch {
          setNotice({ tone: 'error', text: t('failed') })
        } finally {
          setBusy(false)
        }
      }

      return h('div', { className: 'lsd-root' }, heading,
        h('div', { className: 'lsd-row' },
          h('form', {
            className: 'lsd-field',
            onSubmit: event => { event.preventDefault(); commit(draft) },
          },
            h('label', { className: 'lsd-label', htmlFor: fieldId }, t('heading')),
            h('input', {
              className: 'lsd-input', type: 'text', id: fieldId, value: draft, spellCheck: false,
              'aria-describedby': hintId, disabled: busy || !writable,
              placeholder: snapshot.base?.trashDir || '',
              onChange: event => {
                setEdit({ value: event.target.value, revision: edit?.revision ?? snapshot.revision })
                setNotice(null)
              },
            }),
            h('p', { className: 'lsd-hint', id: hintId }, t('hint')),
            h('div', { className: 'lsd-footer' },
              notice && h('p', {
                className: 'lsd-note', 'data-tone': notice.tone,
                role: notice.tone === 'error' ? 'alert' : 'status',
              }, notice.text),
              h('div', { className: 'lsd-actions' },
                h(Button, {
                  size: 'sm', variant: 'ghost',
                  disabled: busy || !writable || value === '',
                  onClick: () => commit(''),
                }, t('reset')),
                h(Button, {
                  size: 'sm', variant: 'primary',
                  disabled: busy || !writable || !dirty,
                  onClick: () => commit(draft),
                }, busy ? t('saving') : t('save'))))),
          !writable && h('p', { className: 'lsd-hint' }, t('readonly'))))
    }

    return {
      inject: ['configForms', 'slots', 'locale'],
      apply(ctx) {
        for (const [lang, messages] of Object.entries(text)) ctx.effect(() => ctx.locale.register(id, lang, messages))
        useCss(ctx)
        const t = ctx.locale.bind(id)
        const form = ctx.configForms.get(id)
        const card = () => h(SettingsCard, { form, t, withTitle: true })
        const inline = () => h(SettingsCard, { form, t })

        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
          { name: 'plugins.bundle.config', key: '@local/dsh-safe-delete' }, inline))
        ctx.slots.inject('settings.section', () => ctx.slots.register(
          { name: 'settings.section', id, order: ORDER, label: () => t('title') }, card))
      },
    }
  },
})
