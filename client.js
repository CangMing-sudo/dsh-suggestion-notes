/**
 * suggestion-notes — Web Client half (browser module loader form).
 *
 * Two seats:
 *  1. `sidebar.panellist` — a sticky-note icon in the global panel rail.
 *  2. `main` (key `suggestion-notes`) — the manager panel that icon opens: a
 *     searchable list of notes with send / edit / delete and an inline editor.
 *
 * Sending goes through a hidden bridge mounted in `conversation.composer.dock`:
 * it owns no visuals, it only keeps the composer's InputActions reachable so a
 * click in the sidebar can put the note into the draft and submit it through the
 * normal input pipeline — the same path Enter takes — so queueing, streaming and
 * permissions behave exactly as usual. When the draft is not empty (or a turn is
 * already in flight) the note is appended instead and the user presses Enter, so
 * nothing already typed is swallowed.
 *
 * Every change goes through `/suggestion-notes/api/*`, served by the Host half.
 */

window.__ModuleLoader__.load({
  id: 'dsh-suggestion-notes',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const API_ROOT = '/suggestion-notes/api'
    const PANEL_ID = 'suggestion-notes'
    const STYLE_ID = 'dsh-suggestion-notes-style'

    const STR = {
      zh: {
        panelTitle: '便签',
        count: (n) => `共 ${n} 条`,
        search: '搜索标题、正文或标签',
        add: '新建便签',
        refresh: '刷新',
        save: '保存',
        cancel: '取消',
        send: '发送到会话',
        edit: '编辑',
        remove: '删除',
        confirmRemove: '确认删除',
        titlePlaceholder: '标题（可留空）',
        bodyPlaceholder: '把要 AI 执行的方法或指令写在这里，例如：把第三张图片拆成两张再重渲染。',
        tagsPlaceholder: '标签，逗号分隔（可留空）',
        empty: '还没有便签。点「新建便签」，或让 AI 把建议存成便签。',
        noMatch: '没有匹配的便签。',
        loading: '加载中…',
        failed: '操作失败：',
        retry: '重试',
        sent: '已作为指令发送',
        appended: '已追加到输入框，按 Enter 发送',
        readyToSend: '已放入输入框（正在生成中），按 Enter 发送',
        noComposer: '当前没有可用的会话输入框，先打开一个会话再发送',
        saved: '已保存',
        removed: '已删除',
        bodyRequired: '正文不能为空',
        targetLabel: '发送到',
        targetCurrent: '当前会话（输入框）',
        targetRunning: '生成中',
        sentTo: '已发送到「{title}」',
        noTargets: '没有可见的其他会话',
        capture: '加入便签',
        captureSaving: '保存中…',
        captureDone: '已加入便签',
        captureFailed: '失败，再试',
        quoteAction: '引用文本',
        captureTitleFallback: '会话摘录',
        captureTag: '选区',
      },
      en: {
        panelTitle: 'Notes',
        count: (n) => `${n} note${n === 1 ? '' : 's'}`,
        search: 'Search title, text or tags',
        add: 'New note',
        refresh: 'Refresh',
        save: 'Save',
        cancel: 'Cancel',
        send: 'Send to session',
        edit: 'Edit',
        remove: 'Delete',
        confirmRemove: 'Confirm delete',
        titlePlaceholder: 'Title (optional)',
        bodyPlaceholder: 'Write the instruction or method here, e.g. split the third image into two and re-render.',
        tagsPlaceholder: 'Tags, comma separated (optional)',
        empty: 'No notes yet. Use "New note", or ask the AI to save a suggestion as a note.',
        noMatch: 'No note matches.',
        loading: 'Loading…',
        failed: 'Failed: ',
        retry: 'Retry',
        sent: 'Sent as an instruction',
        appended: 'Appended to the composer — press Enter to send',
        readyToSend: 'Put in the composer while a turn is running — press Enter to send',
        noComposer: 'No session composer is available here — open a session first',
        saved: 'Saved',
        removed: 'Deleted',
        bodyRequired: 'The body cannot be empty',
        targetLabel: 'Send to',
        targetCurrent: 'This session (composer)',
        targetRunning: 'running',
        sentTo: 'Sent to {title}',
        noTargets: 'No other session is visible',
        capture: 'Add to notes',
        captureSaving: 'Saving…',
        captureDone: 'Added',
        captureFailed: 'Failed, retry',
        quoteAction: 'Quote text',
        captureTitleFallback: 'Conversation excerpt',
        captureTag: 'selection',
      },
    }

    function readLocale() {
      try {
        const lang = document?.documentElement?.lang
        if (typeof lang === 'string' && lang.toLowerCase().startsWith('zh')) return 'zh'
        const nav = navigator?.language
        if (typeof nav === 'string' && nav.toLowerCase().startsWith('zh')) return 'zh'
      } catch {
        /* ignore */
      }
      return 'en'
    }

    function translate(locale, key, vars) {
      const table = STR[locale] ?? STR.en
      const value = table[key] ?? STR.en[key] ?? key
      if (typeof value === 'function') return value(vars)
      if (vars === undefined || vars === null) return value
      return String(value).replace(/\{(\w+)\}/g, (all, name) => (
        vars[name] === undefined ? all : String(vars[name])
      ))
    }

    async function apiGet(action) {
      const response = await fetch(`${API_ROOT}/${action}`, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json' },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json()
    }

    async function apiPost(action, payload) {
      const response = await fetch(`${API_ROOT}/${action}`, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(payload ?? {}),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json()
    }

    /* ------------------------------------------------------------------ */
    /* Composer bridge — invisible, keeps InputActions reachable           */
    /* ------------------------------------------------------------------ */

    const composer = { actions: null, draft: '', phase: 'plain' }

    function ComposerBridge(props) {
      const inputActions = props.inputActions
      const useInput = props.useInput
      const draftRaw = typeof useInput === 'function'
        ? useInput(state => (state !== null && typeof state === 'object' && typeof state.draft === 'string' ? state.draft : ''))
        : ''
      const phaseRaw = typeof useInput === 'function'
        ? useInput(state => (state !== null && typeof state === 'object' && typeof state.phase === 'string' ? state.phase : 'plain'))
        : 'plain'

      React.useEffect(() => {
        const usable = inputActions !== undefined && inputActions !== null
          && typeof inputActions.setDraft === 'function' && typeof inputActions.submit === 'function'
        composer.actions = usable ? inputActions : null
        composer.draft = typeof draftRaw === 'string' ? draftRaw : ''
        composer.phase = typeof phaseRaw === 'string' ? phaseRaw : 'plain'
        return () => {
          composer.actions = null
          composer.draft = ''
          composer.phase = 'plain'
        }
      })

      return null
    }

    /* ------------------------------------------------------------------ */
    /* Sidebar icon                                                        */
    /* ------------------------------------------------------------------ */

    function NotesIcon(props) {
      const size = props !== null && typeof props === 'object' && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        h('path', { d: 'M5 4h14a1 1 0 0 1 1 1v9.5L14.5 20H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z' }),
        h('path', { d: 'M19.5 14.5H14.5V19.5' }),
        h('path', { d: 'M8 8.5h8M8 12h5' }),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Manager panel                                                       */
    /* ------------------------------------------------------------------ */

    function useLocale() {
      const [locale, setLocale] = React.useState(readLocale)
      React.useEffect(() => {
        let observer = null
        try {
          observer = new MutationObserver(() => setLocale(readLocale()))
          observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
        } catch {
          /* ignore */
        }
        const sync = () => setLocale(readLocale())
        window.addEventListener('focus', sync)
        return () => {
          if (observer !== null) observer.disconnect()
          window.removeEventListener('focus', sync)
        }
      }, [])
      return locale
    }

    function formatTime(value) {
      if (typeof value !== 'number' || value <= 0) return ''
      const date = new Date(value)
      const pad = (n) => String(n).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    }

    function matchesQuery(note, query) {
      if (query === '') return true
      const needle = query.toLowerCase()
      const haystack = [note.title ?? '', note.body ?? '', Array.isArray(note.tags) ? note.tags.join(' ') : '']
        .join('\n')
        .toLowerCase()
      return haystack.includes(needle)
    }

    function NotesPanel(props) {
      const locale = useLocale()
      const t = React.useCallback((key, vars) => translate(locale, key, vars), [locale])
      const layout = props.layout
      const [data, setData] = React.useState({ status: 'loading', notes: [], error: '' })
      const [query, setQuery] = React.useState('')
      const [editor, setEditor] = React.useState(null)
      const [flash, setFlash] = React.useState('')
      const [flashKind, setFlashKind] = React.useState('info')
      const [confirming, setConfirming] = React.useState('')
      const [target, setTarget] = React.useState('')
      const [sessions, setSessions] = React.useState([])
      const alive = React.useRef(true)

      const say = React.useCallback((message, kind) => {
        setFlash(message)
        setFlashKind(kind ?? 'info')
      }, [])

      const refresh = React.useCallback(async () => {
        try {
          const result = await apiGet('list')
          if (!alive.current) return
          const notes = Array.isArray(result?.notes) ? result.notes : []
          setData({ status: 'ready', notes, error: '' })
        } catch (error) {
          if (!alive.current) return
          setData(previous => ({
            status: previous.status === 'loading' ? 'error' : previous.status,
            notes: previous.notes,
            error: String(error?.message ?? error),
          }))
        }
        try {
          const catalog = await apiGet('sessions')
          if (!alive.current) return
          const items = Array.isArray(catalog?.sessions) ? catalog.sessions : []
          setSessions(items)
          setTarget(previous => (previous !== '' && !items.some(item => item.id === previous) ? '' : previous))
        } catch {
          /* the picker simply stays on "current session" */
        }
      }, [])

      React.useEffect(() => {
        alive.current = true
        refresh()
        const timer = window.setInterval(refresh, 10000)
        window.addEventListener('focus', refresh)
        return () => {
          alive.current = false
          window.clearInterval(timer)
          window.removeEventListener('focus', refresh)
        }
      }, [refresh])

      React.useEffect(() => {
        if (flash === '') return
        const timer = window.setTimeout(() => setFlash(''), 3200)
        return () => window.clearTimeout(timer)
      }, [flash])

      async function send(note) {
        const text = String(note?.body ?? '').trim()
        if (text === '') return
        if (target !== '') {
          try {
            const result = await apiPost('send', { id: note.id, sessionId: target })
            if (result?.ok === true) {
              const label = sessions.find(item => item.id === target)?.title ?? target.slice(0, 8)
              say(t('sentTo', { title: label }), 'ok')
            } else {
              say(t('failed') + String(result?.error ?? 'send failed'), 'error')
            }
          } catch (error) {
            say(t('failed') + String(error?.message ?? error), 'error')
          }
          return
        }
        const actions = composer.actions
        if (actions === null || typeof actions.setDraft !== 'function' || typeof actions.submit !== 'function') {
          say(t('noComposer'), 'error')
          return
        }
        if (layout !== undefined && layout !== null && typeof layout.selectPanel === 'function') {
          try {
            layout.selectPanel('conversation')
          } catch {
            /* the bridge is what matters; navigation is best effort */
          }
        }
        const draft = typeof composer.draft === 'string' ? composer.draft : ''
        const busy = composer.phase !== 'plain'
        if (draft.trim() !== '' || busy) {
          try {
            actions.setDraft(draft.trim() === '' ? text : `${draft.replace(/\s+$/u, '')}\n${text}`)
            say(busy ? t('readyToSend') : t('appended'), 'info')
          } catch (error) {
            say(t('failed') + String(error?.message ?? error), 'error')
          }
          return
        }
        try {
          actions.setDraft(text)
          actions.submit('queue')
          say(t('sent'), 'ok')
        } catch (error) {
          say(t('failed') + String(error?.message ?? error), 'error')
        }
      }

      async function persist() {
        if (editor === null) return
        const body = String(editor.body ?? '').trim()
        if (body === '') {
          say(t('bodyRequired'), 'error')
          return
        }
        const payload = {
          title: String(editor.title ?? '').trim(),
          body,
          tags: String(editor.tags ?? '').trim(),
        }
        try {
          if (editor.id === '') {
            await apiPost('save', payload)
          } else {
            await apiPost('update', { ...payload, id: editor.id })
          }
          setEditor(null)
          setConfirming('')
          say(t('saved'), 'ok')
          await refresh()
        } catch (error) {
          say(t('failed') + String(error?.message ?? error), 'error')
        }
      }

      async function remove(id) {
        try {
          await apiPost('delete', { id })
          setConfirming('')
          say(t('removed'), 'ok')
          await refresh()
        } catch (error) {
          say(t('failed') + String(error?.message ?? error), 'error')
        }
      }

      const notes = data.notes
      const visible = notes.filter(note => matchesQuery(note, query.trim()))

      const cards = visible.map(note => {
        const editing = editor !== null && editor.id === note.id
        if (editing) {
          return h('article', { key: note.id, className: 'sn-card sn-card-editing' },
            h('input', {
              className: 'sn-input sn-input-title',
              value: editor.title,
              placeholder: t('titlePlaceholder'),
              onChange: (event) => setEditor({ ...editor, title: event.target.value }),
            }),
            h('textarea', {
              className: 'sn-input sn-input-body',
              rows: 5,
              value: editor.body,
              placeholder: t('bodyPlaceholder'),
              onChange: (event) => setEditor({ ...editor, body: event.target.value }),
            }),
            h('input', {
              className: 'sn-input',
              value: editor.tags,
              placeholder: t('tagsPlaceholder'),
              onChange: (event) => setEditor({ ...editor, tags: event.target.value }),
            }),
            h('div', { className: 'sn-actions' },
              h('button', { type: 'button', className: 'sn-btn sn-btn-primary', onClick: () => { persist() } }, t('save')),
              h('button', { type: 'button', className: 'sn-btn', onClick: () => { setEditor(null); setConfirming('') } }, t('cancel')),
            ),
          )
        }
        const tags = Array.isArray(note.tags) ? note.tags : []
        return h('article', { key: note.id, className: 'sn-card' },
          h('div', { className: 'sn-card-head' },
            h('span', { className: 'sn-card-title' }, note.title !== '' ? note.title : (note.excerpt ?? '')),
            h('span', { className: 'sn-card-time' }, formatTime(note.updatedAt)),
          ),
          h('p', { className: 'sn-card-body' }, note.body),
          h('div', { className: 'sn-card-foot' },
            h('div', { className: 'sn-tags' },
              tags.map(tag => h('span', { key: tag, className: 'sn-tag' }, tag)),
            ),
            h('div', { className: 'sn-actions' },
              h('button', { type: 'button', className: 'sn-btn sn-btn-primary', onClick: () => send(note) }, t('send')),
              h('button', {
                type: 'button',
                className: 'sn-btn',
                onClick: () => {
                  setConfirming('')
                  setEditor({ id: note.id, title: note.title ?? '', body: note.body ?? '', tags: (note.tags ?? []).join(', ') })
                },
              }, t('edit')),
              confirming === note.id
                ? [
                  h('button', { key: 'ok', type: 'button', className: 'sn-btn sn-btn-danger', onClick: () => { remove(note.id) } }, t('confirmRemove')),
                  h('button', { key: 'no', type: 'button', className: 'sn-btn', onClick: () => setConfirming('') }, t('cancel')),
                ]
                : h('button', { type: 'button', className: 'sn-btn sn-btn-quiet', onClick: () => setConfirming(note.id) }, t('remove')),
            ),
          ),
        )
      })

      const empty = data.status === 'loading'
        ? h('p', { className: 'sn-placeholder' }, t('loading'))
        : data.status === 'error'
          ? h('div', { className: 'sn-error' },
            t('failed') + data.error,
            h('button', { type: 'button', className: 'sn-btn', onClick: () => refresh() }, t('retry')),
          )
          : h('p', { className: 'sn-placeholder' }, notes.length === 0 ? t('empty') : t('noMatch'))

      const newCard = editor !== null && editor.id === ''
        ? h('article', { className: 'sn-card sn-card-editing' },
          h('input', {
            className: 'sn-input sn-input-title',
            autoFocus: true,
            value: editor.title,
            placeholder: t('titlePlaceholder'),
            onChange: (event) => setEditor({ ...editor, title: event.target.value }),
          }),
          h('textarea', {
            className: 'sn-input sn-input-body',
            rows: 5,
            value: editor.body,
            placeholder: t('bodyPlaceholder'),
            onChange: (event) => setEditor({ ...editor, body: event.target.value }),
          }),
          h('input', {
            className: 'sn-input',
            value: editor.tags,
            placeholder: t('tagsPlaceholder'),
            onChange: (event) => setEditor({ ...editor, tags: event.target.value }),
          }),
          h('div', { className: 'sn-actions' },
            h('button', { type: 'button', className: 'sn-btn sn-btn-primary', onClick: () => { persist() } }, t('save')),
            h('button', { type: 'button', className: 'sn-btn', onClick: () => { setEditor(null); setConfirming('') } }, t('cancel')),
          ),
        )
        : null

      const rows = newCard === null ? cards : [newCard, ...cards]

      return h('div', { className: 'sn-panel' },
        h('header', { className: 'sn-header' },
          h('div', { className: 'sn-head-main' },
            h('h1', { className: 'sn-head-title' }, t('panelTitle')),
            h('span', { className: 'sn-head-count' }, t('count', notes.length)),
          ),
          h('div', { className: 'sn-head-actions' },
            h('input', {
              className: 'sn-input sn-search',
              value: query,
              placeholder: t('search'),
              onChange: (event) => setQuery(event.target.value),
            }),
            h('button', {
              type: 'button',
              className: 'sn-btn',
              onClick: () => { setConfirming(''); setEditor({ id: '', title: '', body: '', tags: '' }) },
            }, t('add')),
            h('button', { type: 'button', className: 'sn-btn', onClick: () => { refresh() } }, t('refresh')),
          ),
        ),
        h('div', { className: 'sn-target' },
          h('span', { className: 'sn-target-label' }, t('targetLabel')),
          h('select', {
            className: 'sn-input sn-select',
            value: target,
            title: t('targetLabel'),
            onChange: (event) => setTarget(event.target.value),
          },
          h('option', { value: '' }, t('targetCurrent')),
          sessions.map(item => h('option', { key: item.id, value: item.id },
            `${item.title}${item.running ? ` · ${t('targetRunning')}` : ''}`)),
          ),
          sessions.length === 0 ? h('span', { className: 'sn-target-hint' }, t('noTargets')) : null,
        ),
        flash === ''
          ? null
          : h('div', { className: `sn-flash sn-flash-${flashKind}` }, flash),
        h('div', { className: 'sn-list' },
          rows.length === 0 ? empty : rows,
        ),
      )
    }

    /* ------------------------------------------------------------------ */
    /* Selection capture — lives in the chat text-selection floating bar   */
    /* ------------------------------------------------------------------ */

    function captureTitle(text) {
      const line = String(text).split('\n').map(part => part.trim()).find(part => part !== '') ?? ''
      const plain = line.replace(/[`*_>#[\]()]/g, '').trim()
      if (plain === '') return ''
      const chars = Array.from(plain)
      return chars.length > 24 ? `${chars.slice(0, 24).join('')}…` : plain
    }

    const CAPTURE_HOST_ID = 'dsh-suggestion-notes-capture'

    function selectionText() {
      try {
        const selection = window.getSelection()
        if (selection === null) return ''
        return String(selection.toString() ?? '').trim()
      } catch {
        return ''
      }
    }

    function selectionSurface() {
      const surface = document.querySelector('[data-text-interaction-surface]')
      if (surface === null) return null
      if (surface.getAttribute('aria-hidden') === 'true') return null
      if (surface.getClientRects().length === 0) return null
      const style = window.getComputedStyle(surface)
      if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') return null
      return surface
    }

    /** A second pill that docks beside the built-in selection bar. */
    function mountSelectionAction() {
      const previous = document.getElementById(CAPTURE_HOST_ID)
      if (previous !== null) previous.remove()

      const host = document.createElement('div')
      host.id = CAPTURE_HOST_ID
      host.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483000;display:none;align-items:center;gap:6px;pointer-events:auto'
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'sn-capture-btn sn-capture-add'
      host.appendChild(button)
      document.body.appendChild(host)

      let state = 'idle'
      let pending = ''
      let resetTimer = null

      const paint = () => {
        const locale = readLocale()
        button.textContent = state === 'saving' ? translate(locale, 'captureSaving')
          : state === 'done' ? `✓ ${translate(locale, 'captureDone')}`
            : state === 'failed' ? translate(locale, 'captureFailed')
              : translate(locale, 'capture')
        button.className = `sn-capture-btn sn-capture-add sn-capture-${state}`
      }
      paint()

      button.addEventListener('pointerdown', (event) => {
        // Keep the browser selection alive until the click handler reads it.
        event.preventDefault()
        event.stopPropagation()
        pending = selectionText()
      })

      button.addEventListener('click', async (event) => {
        event.preventDefault()
        event.stopPropagation()
        if (state === 'saving' || state === 'done') return
        const text = pending !== '' ? pending : selectionText()
        if (text === '') return
        state = 'saving'
        paint()
        try {
          const title = captureTitle(text)
          const locale = readLocale()
          const result = await apiPost('save', {
            title: title === '' ? translate(locale, 'captureTitleFallback') : title,
            body: text,
            tags: [translate(locale, 'captureTag')],
          })
          if (result === null || typeof result !== 'object' || result.ok !== true) {
            throw new Error(typeof result?.error === 'string' ? result.error : 'save failed')
          }
          state = 'done'
          paint()
          resetTimer = setTimeout(() => { state = 'idle'; pending = ''; paint() }, 1000)
        } catch {
          state = 'failed'
          paint()
          resetTimer = setTimeout(() => { state = 'idle'; paint() }, 1800)
        }
      })

      const place = () => {
        const surface = selectionSurface()
        if (surface === null) {
          host.style.display = 'none'
          if (state === 'done') { state = 'idle'; paint() }
          return
        }
        host.style.display = 'inline-flex'
        if (state === 'idle') paint()
        const rect = surface.getBoundingClientRect()
        const width = host.offsetWidth
        const height = host.offsetHeight
        const gap = 6
        let left = rect.right + gap
        let top = rect.top + (rect.height - height) / 2
        if (left + width > window.innerWidth - 8) {
          left = rect.left
          top = rect.bottom + gap
        }
        host.style.left = `${Math.round(left)}px`
        host.style.top = `${Math.round(top)}px`
      }

      const timer = setInterval(place, 120)
      return () => {
        clearInterval(timer)
        if (resetTimer !== null) clearTimeout(resetTimer)
        host.remove()
      }
    }

    /* ------------------------------------------------------------------ */
    /* Style                                                               */
    /* ------------------------------------------------------------------ */

    const CSS = `
.sn-panel{box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column;gap:16px;padding:28px clamp(20px,4vw,48px) 44px;overflow-y:auto;color:var(--dsw-alias-label-primary,#1f2937)}
.sn-panel>*{width:100%;max-width:900px;margin:0 auto}
.sn-header{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-bottom:14px;border-bottom:1px solid var(--dsw-alias-border-l2,#eef0f4)}
.sn-head-main{display:flex;align-items:baseline;gap:10px;min-width:0}
.sn-head-title{margin:0;font-size:19px;font-weight:650;line-height:27px;letter-spacing:.2px}
.sn-head-count{font-size:12px;line-height:18px;padding:2px 9px;border-radius:999px;background:var(--dsw-alias-bg-subtle,#f4f5f7);color:var(--dsw-alias-label-secondary,#7a8291)}
.sn-head-actions{display:flex;align-items:center;gap:8px;flex:0 1 auto;min-width:0}
.sn-search{flex:0 1 240px;min-width:150px;border-radius:11px}
.sn-target{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:8px 12px;border-radius:13px;border:1px solid var(--dsw-alias-border-l2,#eef0f4);background:var(--dsw-alias-bg-subtle,#f9fafb)}
.sn-target-label{font-size:12px;line-height:18px;font-weight:500;color:var(--dsw-alias-label-secondary,#7a8291)}
.sn-select{min-width:200px;max-width:420px;flex:0 1 auto;border-radius:11px}
.sn-target-hint{font-size:12px;color:var(--dsw-alias-label-secondary,#7a8291)}
.sn-list{display:flex;flex-direction:column;gap:10px;min-height:0}
.sn-card{display:flex;flex-direction:column;gap:9px;padding:14px 16px;border-radius:15px;border:1px solid var(--dsw-alias-border-l1,#eceef2);background:var(--dsw-alias-bg-elevated,#fff);box-shadow:0 1px 2px rgba(16,24,40,.04);transition:border-color .16s ease,box-shadow .16s ease,transform .16s ease}
.sn-card:hover{border-color:color-mix(in srgb,#f2b134 45%,var(--dsw-alias-border-l1,#eceef2));box-shadow:0 6px 18px rgba(16,24,40,.07)}
.sn-card-editing{border-color:color-mix(in srgb,#f2b134 60%,transparent);background:linear-gradient(180deg,#fffdf8,#fffaf0);box-shadow:0 8px 22px rgba(196,140,32,.10)}
.sn-card-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;min-width:0}
.sn-card-title{font-size:13px;font-weight:600;letter-spacing:.1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sn-card-time{flex:0 0 auto;font-size:11px;color:var(--dsw-alias-label-secondary,#9aa1ad);font-variant-numeric:tabular-nums}
.sn-card-body{margin:0;font-size:13px;line-height:1.65;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-secondary,#4b5563);display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.sn-card-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.sn-tags{display:flex;gap:6px;flex-wrap:wrap;min-width:0}
.sn-tag{font-size:11px;line-height:17px;padding:0 8px;border-radius:999px;background:color-mix(in srgb,#f2b134 15%,transparent);color:#9a6b16}
.sn-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sn-btn{all:unset;box-sizing:border-box;cursor:pointer;font-size:12px;line-height:18px;padding:4px 13px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);color:var(--dsw-alias-label-primary,#3d4450);background:var(--dsw-alias-bg-elevated,#fff);white-space:nowrap;transition:background .15s ease,border-color .15s ease,color .15s ease,box-shadow .15s ease}
.sn-btn:hover{background:var(--dsw-alias-bg-hover,#f5f6f8);border-color:#dfe2e8}
.sn-btn:focus-visible{box-shadow:0 0 0 3px color-mix(in srgb,#f2b134 22%,transparent)}
.sn-btn-primary{border-color:#f0d59b;background:linear-gradient(180deg,#fdf6e7,#fbeccd);color:#8a5a00;font-weight:550}
.sn-btn-primary:hover{background:linear-gradient(180deg,#fdf2dc,#f9e6bd);border-color:#ebc97f}
.sn-btn-danger{color:#b93b2e;border-color:#f3d2cc;background:#fdf5f4}
.sn-btn-danger:hover{background:#fbeae7;border-color:#eec0b7}
.sn-btn-quiet{color:var(--dsw-alias-label-secondary,#7a8291);border-color:transparent;background:transparent}
.sn-btn-quiet:hover{background:var(--dsw-alias-bg-hover,#f5f6f8);border-color:transparent}
.sn-input{all:unset;box-sizing:border-box;width:100%;font:inherit;font-size:13px;line-height:1.55;padding:7px 12px;border-radius:11px;border:1px solid var(--dsw-alias-border-l1,#e6e8ec);background-color:var(--dsw-alias-bg-elevated,#fff);color:var(--dsw-alias-label-primary,#1f2937);outline:none!important;caret-color:#c8891f;transition:border-color .16s ease,box-shadow .16s ease,background-color .16s ease}
.sn-input::placeholder{color:#a9afb9}
.sn-input:hover{border-color:#d9dde4}
.sn-input:focus,.sn-input:focus-visible{border-color:#eebc5c;box-shadow:0 0 0 3px rgba(242,177,52,.20);background-color:#fffdf8;outline:none!important}
.sn-input-title{font-weight:600}
.sn-input-body{resize:vertical;min-height:88px}
.sn-input.sn-select{width:auto;cursor:pointer;appearance:none;-webkit-appearance:none;padding-right:32px;
  background-image:url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath d='M2.6 4.6 6 7.9l3.4-3.3' fill='none' stroke='%23909aa6' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat:no-repeat;background-position:right 11px center}
.sn-placeholder{margin:8px 0 0;font-size:13px;color:var(--dsw-alias-label-secondary,#9aa1ad);text-align:center;padding:28px 0}
.sn-flash{font-size:12px;line-height:18px;padding:7px 12px;border-radius:11px;background:color-mix(in srgb,#f2b134 12%,transparent);color:#8a5a00}
.sn-flash-ok{background:color-mix(in srgb,#16a34a 11%,transparent);color:#15803d}
.sn-flash-error{background:color-mix(in srgb,#dc2626 9%,transparent);color:#b3261e}
.sn-error{display:flex;align-items:center;gap:10px;font-size:12px;color:#b3261e}
.sn-capture{display:flex;align-items:center;gap:6px}
.sn-capture-btn{all:unset;box-sizing:border-box;cursor:pointer;font:var(--dsw-font-xs-13,500 13px/1.35 inherit);padding:5px 11px;border-radius:999px;background:var(--dsw-alias-button-floating-fill,#fff);box-shadow:var(--dsw-elevation-panel,0 2px 10px rgba(16,24,40,.12));color:var(--dsw-alias-label-primary,#1f2937);white-space:nowrap;transition:background .14s ease}
.sn-capture-btn:hover{background:var(--dsw-alias-button-floating-hover,#f4f5f7)}
.sn-capture-add{color:#8a5a00;background:linear-gradient(180deg,#fdf6e7,#fbeccd)}
.sn-capture-add:hover{background:linear-gradient(180deg,#fdf2dc,#f9e6bd)}
.sn-capture-done{color:#15803d;background:color-mix(in srgb,#16a34a 12%,#fff)}
.sn-capture-failed{color:#b3261e}
`

    function injectStyle() {
      if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return
      const existing = document.getElementById(STYLE_ID)
      if (existing !== null) {
        // A previous bundle already injected the sheet; overwrite it so hot-reloaded
        // styles take effect instead of being shadowed by the stale copy.
        existing.textContent = CSS
        return
      }
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = CSS
      document.head.appendChild(style)
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        if (typeof ctx.effect === 'function') ctx.effect(injectStyle, 'suggestion-notes: style sheet')
        else injectStyle()

        const layout = typeof ctx.layout === 'object' && ctx.layout !== null ? ctx.layout : undefined

        // Invisible: keeps the session composer's InputActions reachable for the panel.
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'suggestion-notes-bridge',
            order: 90,
          }, ComposerBridge))

        // Chat text selection: a second pill docked beside the built-in bar.
        if (typeof document !== 'undefined') {
          ctx.effect(() => mountSelectionAction(), 'suggestion-notes: selection capture')
        }
        // Sidebar rail icon.
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 40,
            label: () => translate(readLocale(), 'panelTitle'),
          }, NotesIcon))

        // The manager panel the icon opens.
        ctx.slots.inject('main', () =>
          ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
          }, () => h(NotesPanel, { layout })))
      },
    }
  },
})
