/**
 * suggestion-notes — Host half.
 *
 * Stores the notes that hold suggestions / methods produced during a task, and
 * exposes them to two callers:
 *   - the model, through the `suggestion_note` tool (save / list / get / update / delete);
 *   - the Web Client strip under the composer, through a package-private JSON API
 *     at `/suggestion-notes/api/*` (the Client never sends messages itself: it
 *     fills and submits the normal composer draft).
 *
 * Storage is one JSON document under `<DSH_HOME>/plugin-data/suggestion-notes/notes.json`.
 * Notes are small; the file is written atomically (tmp + rename) and rewritten
 * whole, so a crash never leaves a truncated document.
 */

import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'

export const name = 'suggestion-notes'

export const inject = ['tools', 'webServer']

const DEFAULTS = {
  /** Hard cap on stored notes; the oldest unpinned note is dropped past it. */
  maxNotes: 200,
  /** Longest accepted note body, in characters. */
  maxBodyChars: 8000,
}

function defaultDataDir() {
  const home = typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim() !== ''
    ? process.env.DSH_HOME.trim()
    : path.join(os.homedir(), '.dsh')
  return path.join(home, 'plugin-data', 'suggestion-notes')
}

export function apply(ctx, config) {
  const cfg = { ...DEFAULTS }
  if (config !== null && typeof config === 'object') {
    for (const key of Object.keys(DEFAULTS)) {
      const value = config[key]
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) cfg[key] = Math.floor(value)
    }
  }

  const dataDir = defaultDataDir()
  const dataFile = path.join(dataDir, 'notes.json')

  /** @type {{ version: number, notes: Array<Record<string, unknown>> } | null} */
  let cache = null
  let cacheStamp = -2
  /** Serializes writes so two callers never interleave a whole-document rewrite. */
  let writeChain = Promise.resolve()

  const now = () => Date.now()

  function newId() {
    return 'sn_' + now().toString(36) + Math.random().toString(36).slice(2, 6)
  }

  function normalizeTags(value) {
    const raw = Array.isArray(value)
      ? value
      : typeof value === 'string' ? value.split(/[,，\s]+/u) : []
    const out = []
    for (const item of raw) {
      if (typeof item !== 'string') continue
      const tag = item.trim().replace(/^#/u, '')
      if (tag === '' || tag.length > 24) continue
      if (!out.includes(tag)) out.push(tag)
      if (out.length >= 8) break
    }
    return out
  }

  function normalizeNote(raw) {
    if (raw === null || typeof raw !== 'object') return null
    const id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : newId()
    const body = typeof raw.body === 'string' ? raw.body : ''
    if (body.trim() === '') return null
    return {
      id,
      title: typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : '',
      body: body.slice(0, cfg.maxBodyChars),
      tags: normalizeTags(raw.tags),
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : now(),
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : now(),
      sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
    }
  }

  function normalizeDoc(raw) {
    const notes = []
    if (raw !== null && typeof raw === 'object' && Array.isArray(raw.notes)) {
      for (const item of raw.notes) {
        const note = normalizeNote(item)
        if (note !== null) notes.push(note)
      }
    }
    notes.sort((a, b) => b.updatedAt - a.updatedAt)
    return { version: 1, notes: notes.slice(0, cfg.maxNotes) }
  }

  /** Cheap change detector so an external edit of notes.json is not shadowed by the cache. */
  async function stamp() {
    try {
      const info = await fs.stat(dataFile)
      return info.mtimeMs * 1000 + info.size
    } catch {
      return -1
    }
  }

  async function load() {
    const current = await stamp()
    if (cache !== null && current === cacheStamp) return cache
    try {
      const text = await fs.readFile(dataFile, 'utf8')
      cache = normalizeDoc(JSON.parse(text))
    } catch {
      cache = { version: 1, notes: [] }
    }
    cacheStamp = current
    return cache
  }

  async function persist() {
    const doc = cache ?? { version: 1, notes: [] }
    doc.notes.sort((a, b) => b.updatedAt - a.updatedAt)
    const text = JSON.stringify(doc, null, 2)
    const run = writeChain.then(async () => {
      await fs.mkdir(dataDir, { recursive: true })
      const tmp = dataFile + '.' + process.pid + '.tmp'
      await fs.writeFile(tmp, text, 'utf8')
      // Windows cannot rename over an existing file; remove first, then rename.
      await fs.rm(dataFile, { force: true })
      await fs.rename(tmp, dataFile)
      cacheStamp = await stamp()
    })
    writeChain = run.catch(() => {})
    await run
  }

  /** Compact projection used by the Client and by list-style tool output. */
  function excerpt(note) {
    const firstLine = note.body.split(/\r?\n/u).find(line => line.trim() !== '') ?? ''
    const text = firstLine.trim()
    return text.length > 80 ? text.slice(0, 80) + '…' : text
  }

  function publicNote(note) {
    return {
      id: note.id,
      title: note.title,
      body: note.body,
      tags: note.tags,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      excerpt: excerpt(note),
    }
  }

  async function saveNote(input) {
    const body = typeof input.body === 'string' ? input.body.trim() : ''
    if (body === '') return { ok: false, error: 'body is required' }
    if (body.length > cfg.maxBodyChars) {
      return { ok: false, error: 'body is longer than ' + cfg.maxBodyChars + ' characters' }
    }
    const doc = await load()
    const timestamp = now()
    const note = {
      id: newId(),
      title: typeof input.title === 'string' ? input.title.trim().slice(0, 120) : '',
      body: body.slice(0, cfg.maxBodyChars),
      tags: normalizeTags(input.tags),
      createdAt: timestamp,
      updatedAt: timestamp,
      sessionId: typeof input.sessionId === 'string' ? input.sessionId : '',
    }
    doc.notes.unshift(note)
    if (doc.notes.length > cfg.maxNotes) doc.notes = doc.notes.slice(0, cfg.maxNotes)
    await persist()
    return { ok: true, note: publicNote(note), total: doc.notes.length }
  }

  async function updateNote(input) {
    const id = typeof input.id === 'string' ? input.id : ''
    if (id === '') return { ok: false, error: 'id is required' }
    const doc = await load()
    const note = doc.notes.find(item => item.id === id)
    if (note === undefined) return { ok: false, error: 'no note with id ' + id }
    if (typeof input.title === 'string') note.title = input.title.trim().slice(0, 120)
    if (typeof input.body === 'string') {
      const body = input.body.trim()
      if (body === '') return { ok: false, error: 'body cannot be empty' }
      if (body.length > cfg.maxBodyChars) {
        return { ok: false, error: 'body is longer than ' + cfg.maxBodyChars + ' characters' }
      }
      note.body = body.slice(0, cfg.maxBodyChars)
    }
    if (input.tags !== undefined) note.tags = normalizeTags(input.tags)
    note.updatedAt = now()
    await persist()
    return { ok: true, note: publicNote(note), total: doc.notes.length }
  }

  async function deleteNote(id) {
    if (typeof id !== 'string' || id === '') return { ok: false, error: 'id is required' }
    const doc = await load()
    const before = doc.notes.length
    doc.notes = doc.notes.filter(item => item.id !== id)
    if (doc.notes.length === before) return { ok: false, error: 'no note with id ' + id }
    await persist()
    return { ok: true, total: doc.notes.length }
  }

  async function listNotes(query) {
    const doc = await load()
    const needle = typeof query === 'string' ? query.trim().toLowerCase() : ''
    const notes = needle === ''
      ? doc.notes
      : doc.notes.filter(note =>
        (note.title + '\n' + note.body + '\n' + note.tags.join(' ')).toLowerCase().includes(needle))
    return { ok: true, notes: notes.map(publicNote), total: doc.notes.length }
  }

  async function getNote(id) {
    const doc = await load()
    const note = doc.notes.find(item => item.id === id)
    if (note === undefined) return { ok: false, error: 'no note with id ' + String(id) }
    return { ok: true, note: publicNote(note), total: doc.notes.length }
  }

  function formatList(notes) {
    if (notes.length === 0) return '（暂无便签）'
    return notes.map((note, index) => {
      const title = note.title === '' ? '(untitled)' : note.title
      const tags = note.tags.length > 0 ? '  #' + note.tags.join(' #') : ''
      return `${index + 1}. [${note.id}] ${title}${tags}\n   ${note.excerpt}`
    }).join('\n')
  }

  // ---------- model-facing tool ----------
  ctx.tools.register({
    name: 'suggestion_note',
    description: [
      '管理"便签"：把任务中出现的建议、方法、方案或步骤存成便签，用户可在输入框下方一键把便签内容作为指令发给你。',
      'action="save"：保存一条新便签（body 必填，用可执行的口吻写清"要做什么/怎么做"；title 简短；tags 逗号分隔）。',
      '当你给用户列出了可选建议、替代方案、分步做法，或用户说"记下来/存成便签"时，主动调用 save，一次一条，不要把整段回复抄进去。',
      'action="list"：列出全部便签（可用 query 过滤）。',
      'action="get"：取某条便签全文（需要 id）。当用户说"用便签…/按便签做/执行第 N 条"时，先 list 定位，再 get 取全文，然后严格按便签内容执行。',
      'action="update"：更新标题/正文/标签（需要 id）。',
      'action="delete"：删除便签（需要 id）。',
    ].join('\n'),
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['save', 'list', 'get', 'update', 'delete'],
          description: 'One of: save, list, get, update, delete.',
        },
        id: {
          type: 'string',
          description: 'Note id (for get, update, delete).',
        },
        title: {
          type: 'string',
          description: 'Short note title for save/update, for example "拆图方案".',
        },
        body: {
          type: 'string',
          description: 'Note text for save/update: the suggestion or method itself, written as an actionable instruction.',
        },
        tags: {
          type: 'string',
          description: 'Comma-separated tags for save/update, for example "ppt,配色".',
        },
        query: {
          type: 'string',
          description: 'Filter text for list: matches title, body, and tags.',
        },
        sessionId: {
          type: 'string',
          description: 'Origin Session id for save; optional.',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          error: { type: 'string' },
          total: { type: 'number' },
        },
      },
      render(_args, value) {
        const result = value !== null && typeof value === 'object' ? value : {}
        if (result.ok !== true) return [{ type: 'text', text: '失败：' + String(result.error ?? '未知错误') }]
        if (Array.isArray(result.notes)) {
          return [{ type: 'text', text: `共 ${result.total ?? result.notes.length} 条便签\n` + formatList(result.notes) }]
        }
        if (result.note !== undefined) {
          const note = result.note
          const title = note.title === '' ? '(untitled)' : note.title
          return [{ type: 'text', text: `便签 [${note.id}] ${title}\n\n${note.body}` }]
        }
        return [{ type: 'text', text: `已删除，剩余 ${result.total ?? 0} 条便签` }]
      },
    },
    async execute(args) {
      const input = args !== null && typeof args === 'object' ? args : {}
      const action = typeof input.action === 'string' ? input.action.trim().toLowerCase() : ''
      switch (action) {
        case 'save': return await saveNote(input)
        case 'list': return await listNotes(input.query)
        case 'get': return await getNote(typeof input.id === 'string' ? input.id : '')
        case 'update': return await updateNote(input)
        case 'delete': return await deleteNote(input.id)
        default: return { ok: false, error: 'unknown action ' + JSON.stringify(action) }
      }
    },
  })

  // ---------- delivery, optionally into a chosen Session ----------
  /**
   * `sessionController` is a soft dependency: the panel's default path still fills
   * the composer through the Client bridge when this plugin half cannot reach it.
   */
  function sessionController() {
    const controller = typeof ctx.get === 'function' ? ctx.get('sessionController') : undefined
    return controller === undefined || controller === null ? null : controller
  }

  /** Visible, non-subagent Sessions, newest first, for the panel's target picker. */
  async function listSessions() {
    const controller = sessionController()
    if (controller === null) return { ok: true, available: false, sessions: [] }
    try {
      const value = await controller.list({}, AbortSignal.timeout(15000))
      const items = Array.isArray(value?.items) ? value.items : []
      const sessions = items
        .filter(item => item !== null && typeof item === 'object' && item.origin !== 'subagent')
        .map(item => {
          const hints = item.projections?.values ?? {}
          const title = typeof hints.title === 'string' ? hints.title.trim() : ''
          return {
            id: String(item.sessionId),
            title,
            running: item.running === true,
            updatedAt: Number(item.updatedAt ?? 0),
          }
        })
        /* Untitled rows are internal bookkeeping sessions (memory banks and the
           like); only a running one is worth offering as a delivery target. */
        .filter(item => item.title !== '' || item.running)
        .map(item => ({ ...item, title: item.title === '' ? item.id.slice(0, 8) : item.title }))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 40)
      return { ok: true, available: true, sessions }
    } catch (error) {
      return { ok: false, available: true, sessions: [], error: String(error?.message ?? error) }
    }
  }

  /**
   * Admit one prompt into `sessionId` through the Session controller — the same
   * admission path the composer uses, so queueing and permissions stay identical.
   */
  async function sendToSession(input) {
    const sessionId = typeof input?.sessionId === 'string' ? input.sessionId.trim() : ''
    if (sessionId === '') return { ok: false, error: 'sessionId is required' }
    let text = typeof input?.text === 'string' ? input.text.trim() : ''
    if (text === '' && typeof input?.id === 'string') {
      const found = (await load()).notes.find(note => note.id === input.id)
      if (found === undefined) return { ok: false, error: 'note not found' }
      text = `${found.title === '' ? '' : `${found.title}\n`}${found.body}`.trim()
    }
    if (text === '') return { ok: false, error: 'text is required' }
    const controller = sessionController()
    if (controller === null) return { ok: false, error: 'session delivery unavailable' }
    try {
      await controller.prompt({
        requestId: randomUUID(),
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text }],
        clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }, AbortSignal.timeout(30000))
      return { ok: true }
    } catch (error) {
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  // ---------- package-private JSON API for the Client strip ----------
  ctx.effect(
    () => {
      const handler = async (req, res) => {
        const sendJson = (status, payload) => {
          res.writeHead(status, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          })
          res.end(JSON.stringify(payload))
        }
        try {
          const urlPath = String(req.url ?? '').split('?')[0].replace(/\/+$/u, '')
          const action = urlPath.endsWith('/api/list') ? 'list'
            : urlPath.endsWith('/api/save') ? 'save'
              : urlPath.endsWith('/api/update') ? 'update'
                : urlPath.endsWith('/api/delete') ? 'delete'
                  : urlPath.endsWith('/api/sessions') ? 'sessions'
                    : urlPath.endsWith('/api/send') ? 'send' : ''
          if (req.method === 'GET' && action === 'list') {
            const listed = await listNotes('')
            sendJson(200, { ok: true, notes: listed.notes, total: listed.total })
            return
          }
          if (req.method === 'GET' && action === 'sessions') {
            sendJson(200, await listSessions())
            return
          }
          if (req.method === 'POST' && action !== '') {
            let args = {}
            try {
              const chunks = []
              let size = 0
              for await (const chunk of req) {
                size += chunk.length
                if (size > 65536) throw new Error('request body too large')
                chunks.push(chunk)
              }
              const raw = Buffer.concat(chunks).toString('utf8')
              if (raw !== '') args = JSON.parse(raw)
            } catch (error) {
              sendJson(400, { ok: false, error: String(error?.message ?? error) })
              return
            }
            if (action === 'send') {
              sendJson(200, await sendToSession(args))
              return
            }
            if (action === 'save') {
              sendJson(200, await saveNote(args))
              return
            }
            if (action === 'update') {
              sendJson(200, await updateNote(args))
              return
            }
            sendJson(200, await deleteNote(args.id))
            return
          }
          sendJson(404, { ok: false, error: 'unknown suggestion-notes endpoint' })
        } catch (error) {
          sendJson(500, { ok: false, error: String(error?.message ?? error) })
        }
      }
      return ctx.webServer.register({ kind: 'prefix', path: '/suggestion-notes', handler })
    },
    'suggestion-notes: notes API routes',
  )
}
