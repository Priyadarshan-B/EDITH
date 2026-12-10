import {create} from 'zustand';
import {LifeNotification} from '../api/life';

interface NotifyState {
  /** Toasts currently on screen (newest last). */
  toasts: LifeNotification[];
  push: (n: LifeNotification) => void;
  dismiss: (id: string) => void;
}

export const useNotifyStore = create<NotifyState>(set => ({
  toasts: [],
  push: n =>
    set(state => ({
      toasts: [...state.toasts.filter(t => t.id !== n.id), n].slice(-3),
    })),
  dismiss: id => set(state => ({toasts: state.toasts.filter(t => t.id !== id)})),
}));
