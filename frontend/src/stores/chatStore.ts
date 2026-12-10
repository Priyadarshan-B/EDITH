import {create} from 'zustand';
import {ChatMessage, ConversationItem, RouteInfo} from '../types';

interface ChatState {
  messages: ChatMessage[];
  conversations: ConversationItem[];
  activeConversationId: string | null;
  isStreaming: boolean;
  /** Short live cue while EDITH works ("Searching, boss…", "On it!"); cleared on the first token. */
  statusText: string | null;
  activeModel: string;
  setStatusText: (text: string | null) => void;
  setConversations: (conversations: ConversationItem[]) => void;
  setActiveConversationId: (id: string | null) => void;
  setMessages: (messages: ChatMessage[]) => void;
  addMessage: (msg: Omit<ChatMessage, 'id' | 'timestamp'>) => string;
  appendStreamToken: (token: string) => void;
  finishStreaming: () => void;
  /** Records which engine (offline local / online cloud) is answering the last assistant message. */
  setLastAssistantRoute: (route: RouteInfo) => void;
  setActiveModel: (model: string) => void;
  clearMessages: () => void;
}

export const useChatStore = create<ChatState>(set => ({
  messages: [],
  conversations: [],
  activeConversationId: null,
  isStreaming: false,
  statusText: null,
  activeModel: 'edith:latest',

  setStatusText: statusText => set({statusText}),

  setConversations: conversations => set({conversations}),
  setActiveConversationId: activeConversationId => set({activeConversationId}),
  setMessages: messages => set({messages}),

  addMessage: msg => {
    const id = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set(state => ({
      messages: [
        ...state.messages,
        {
          ...msg,
          id,
          timestamp: Date.now(),
        },
      ],
      // A placeholder reply means a request is in flight: block double-sends right away,
      // not only after the first token arrives.
      isStreaming: msg.isStreaming ? true : state.isStreaming,
    }));
    return id;
  },

  appendStreamToken: token =>
    set(state => {
      if (state.messages.length === 0) return state;
      const lastIndex = state.messages.length - 1;
      const lastMsg = state.messages[lastIndex];
      if (lastMsg.role !== 'assistant') return state;

      const next = state.messages.slice();
      next[lastIndex] = {
        ...lastMsg,
        content: lastMsg.content + token,
        isStreaming: true,
      };
      return {messages: next, isStreaming: true, statusText: null};
    }),

  finishStreaming: () =>
    set(state => {
      if (state.messages.length === 0) return {isStreaming: false};
      const lastIndex = state.messages.length - 1;
      const lastMsg = state.messages[lastIndex];
      if (lastMsg.role !== 'assistant') return {isStreaming: false};

      const next = state.messages.slice();
      next[lastIndex] = {
        ...lastMsg,
        isStreaming: false,
      };
      return {messages: next, isStreaming: false, statusText: null};
    }),

  setLastAssistantRoute: route =>
    set(state => {
      const idx = state.messages.length - 1;
      const last = state.messages[idx];
      if (!last || last.role !== 'assistant') return state;
      const next = state.messages.slice();
      next[idx] = {...last, route, modelUsed: route.model !== 'none' ? route.model : last.modelUsed};
      return {messages: next};
    }),

  setActiveModel: activeModel => set({activeModel}),
  clearMessages: () => set({messages: [], activeConversationId: null, isStreaming: false, statusText: null}),
}));
