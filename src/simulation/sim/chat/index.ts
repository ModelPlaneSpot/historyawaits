import { registerUpgrade } from '../core'
import { withArticles } from '../../modules/news'
import { chatsOf, openChat } from './store'

/** Saves from before International Chat: every bilateral talk becomes a
 *  conversation with its full history. */
registerUpgrade(24, (state) => {
  const chats = chatsOf(state)
  for (const [id, t] of Object.entries(state.sim!.talks ?? {})) {
    if (!t.messages.length || t.chatId || !state.entities[id]) continue
    const c = openChat(state, [id], t.messages[0].turn)
    if (!c) continue
    for (const m of t.messages) c.messages.push({ id: c.nextId++, turn: m.turn, from: m.from === 'us' ? state.playerEntityId : m.from === 'them' ? id : 'record', to: [], replyTo: null, text: withArticles(m.text), mood: null, proposalId: null, hint: null })
    c.lastTurn = t.lastTurn
    c.unread = t.unread ? 1 : 0
    t.chatId = c.id
    chats[c.id] = c
  }
})

export * from './store'
export * from './actions'
export { sayInChat, discuss } from './converse'
export { readMatter, SUBJECT_NAME } from './topic'
export { advanceChats } from './advance'
