import type { Chat, ChatMessage, ChatProposal, WorldState } from '@/domain/schemas'
import { withArticles } from '../../modules/news'
import { nextSimId } from '../ids'
import { partnerName } from '../talkPartners'

/** The conversations themselves: creating them, writing into them. Nothing
 *  here decides anything (see converse.ts and actions.ts). */
export const chatsOf = (state: WorldState): Record<string, Chat> => (state.sim!.chats ??= {})
/** How a government answers when the talk turns to the world at large;
 *  filled in by converse.ts (which itself builds on the talks). */
export const worldTalk: { answer: (state: WorldState, id: string, said: string, strict: boolean) => string | null } = { answer: () => null }
export const chatName = (state: WorldState, id: string): string => partnerName(state, id).name

const short = (l: string[]) => (l.length > 3 ? `${l.slice(0, 3).join(', ')} and ${l.length - 3} more` : l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : (l[0] ?? ''))

/** Opens a conversation. Unknown countries and the player are left out. */
export function openChat(state: WorldState, ids: string[], turn: number, opts: { title?: string; by?: string } = {}): Chat | null {
  const me = state.playerEntityId
  const memberIds = [...new Set(ids)].filter((x) => x !== me && state.entities[x])
  if (!memberIds.length) return null
  const chat: Chat = {
    id: nextSimId(state, 'CHAT'), title: (opts.title?.trim() || short(memberIds.map((x) => chatName(state, x)))).slice(0, 80), group: memberIds.length > 1, memberIds, leftIds: [], createdBy: opts.by ?? me,
    createdTurn: turn, lastTurn: turn, nextId: 1, messages: [], proposals: [], unread: 0, archived: false, topic: null, views: {}, blocs: [], queue: [], said: [], marks: {}, asked: null,
  }
  chatsOf(state)[chat.id] = chat
  return chat
}

export function post(chat: Chat, from: string, text: string, turn: number, o: Partial<Pick<ChatMessage, 'to' | 'replyTo' | 'mood' | 'proposalId' | 'hint'>> = {}): ChatMessage {
  const m: ChatMessage = { id: chat.nextId++, turn, from, to: o.to ?? [], replyTo: o.replyTo ?? null, text: withArticles(text), mood: o.mood ?? null, proposalId: o.proposalId ?? null, hint: o.hint ?? null }
  chat.messages.push(m)
  chat.lastTurn = turn
  return m
}
/** A message the player has not asked for: it counts as unread. */
export function arrive(chat: Chat, from: string, text: string, turn: number, o: Parameters<typeof post>[4] = {}): ChatMessage {
  chat.unread += 1
  chat.archived = false
  return post(chat, from, text, turn, o)
}

/** The one-to-one conversation with a government that is in use now. */
export function privateChat(state: WorldState, id: string, turn: number, create = true): Chat | null {
  const chosen = state.sim!.talks?.[id]?.chatId
  const chats = chatsOf(state)
  if (chosen && chats[chosen]) return chats[chosen]
  const l = Object.values(chats).filter((c) => !c.group && c.memberIds[0] === id).sort((a, b) => b.lastTurn - a.lastTurn)
  const c = l[0] ?? (create ? openChat(state, [id], turn) : null)
  if (c && state.sim!.talks?.[id]) state.sim!.talks[id].chatId = c.id
  return c
}

/** Called for every line of the bilateral talks (sim/talks.ts). */
export function mirror(state: WorldState, id: string, from: 'us' | 'them' | 'record', text: string, turn: number): void {
  const c = privateChat(state, id, turn)
  if (c) post(c, from === 'us' ? state.playerEntityId : from === 'them' ? id : 'record', text, turn, from === 'record' ? {} : { to: [from === 'us' ? id : state.playerEntityId] })
}
export function flagUnread(state: WorldState, id: string): void {
  const c = privateChat(state, id, state.turn)
  if (c) { c.unread += 1; c.archived = false }
}

export const activeMembers = (state: WorldState, c: Chat): string[] => c.memberIds.filter((x) => !c.leftIds.includes(x) && state.entities[x])
export const findProposal = (c: Chat, id: string): ChatProposal | null => c.proposals.find((p) => p.id === id) ?? null
export const mark = (c: Chat, key: string, turn: number, gap: number): boolean => { if (c.marks[key] != null && turn - c.marks[key] < gap) return false; c.marks[key] = turn; return true }

export function readChat(state: WorldState, chatId: string): void {
  const c = chatsOf(state)[chatId]
  if (!c) return
  c.unread = 0
  const t = c.group ? null : state.sim!.talks?.[c.memberIds[0]]
  if (t) t.unread = false
}
export function renameChat(state: WorldState, chatId: string, title: string): void {
  const c = chatsOf(state)[chatId]
  if (c && title.trim()) c.title = title.trim().slice(0, 80)
}
export function archiveChat(state: WorldState, chatId: string, archived: boolean): void {
  const c = chatsOf(state)[chatId]
  if (c) c.archived = archived
}
/** Removes the conversation from the list. Treaties, memories and whatever
 *  else was agreed in it live elsewhere and stay. */
export function deleteChat(state: WorldState, chatId: string): void {
  const c = chatsOf(state)[chatId]
  if (!c) return
  const t = c.group ? null : state.sim!.talks?.[c.memberIds[0]]
  if (t && (t.chatId === chatId || !t.chatId)) { t.unread = false; t.open = null; delete t.chatId }
  delete chatsOf(state)[chatId]
}
