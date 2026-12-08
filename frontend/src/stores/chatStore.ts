import {create} from 'zustand';
import {ChatMessage, ConversationItem} from '../types';

interface ChatState {
  messages: ChatMessage[];
  conversations: ConversationItem[];
  activeConversationId: string | null;
  isStreaming: boolean;
  activeModel: string;
  setConversations: (conversations: ConversationItem[]) => void;
  setActiveConversationId: (id: string | null) => void;
  setMessages: (messages: ChatMessage[]) => void;
  addMessage: (msg: Omit<ChatMessage, 'id' | 'timestamp'>) => string;
  appendStreamToken: (token: string) => void;
  finishStreaming: () => void;
  setActiveModel: (model: string) => void;
  clearMessages: () => void;
}

export const useChatStore = create<ChatState>(set => ({
  messages: [],
  conversations: [],
  activeConversationId: null,
  isStreaming: false,
  activeModel: 'gemma4:e2b',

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
      return {messages: next, isStreaming: true};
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
      return {messages: next, isStreaming: false};
    }),

  setActiveModel: activeModel => set({activeModel}),
  clearMessages: () => set({messages: [], activeConversationId: null, isStreaming: false}),
}));
