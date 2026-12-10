import {create} from 'zustand';
import {ReasoningTraceItem} from '../types';

interface TraceStoreState {
  events: ReasoningTraceItem[];
  setEvents: (events: ReasoningTraceItem[]) => void;
  pushEvent: (event: ReasoningTraceItem) => void;
}

export const useTraceStore = create<TraceStoreState>(set => ({
  events: [],
  setEvents: events => set({events: events.slice(0, 30)}),
  pushEvent: event =>
    set(state => {
      const filtered = state.events.filter(e => e.id !== event.id);
      return {events: [event, ...filtered].slice(0, 30)};
    }),
}));
