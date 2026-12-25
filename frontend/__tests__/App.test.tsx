import {describe, expect, it, jest} from '@jest/globals';

jest.mock('@react-native-async-storage/async-storage', () => ({
  multiGet: jest.fn(async () => []),
  setItem: jest.fn(async () => {}),
  removeItem: jest.fn(async () => {}),
}));

import {Colors} from '../src/theme/tokens';
import {getApiBase, getWsUrl, setApiBase} from '../src/api/config';
import {useChatStore} from '../src/stores/chatStore';
import {useTraceStore} from '../src/stores/traceStore';
import {normalizeEdithTranscript} from '../src/utils/voiceBridge';

describe('EDITH React Native Core', () => {
  it('exposes midnight violet theme tokens', () => {
    expect(Colors.bgBase).toBe('#08080E');
    expect(Colors.teal).toBe('#8B7BFF');
    expect(Colors.cyan).toBe('#B8AEFF');
  });

  it('resolves API and WebSocket URLs dynamically', () => {
    setApiBase('http://192.168.1.44:18425/');
    expect(getApiBase()).toBe('http://192.168.1.44:18425');
    expect(getWsUrl()).toBe('ws://192.168.1.44:18425/ws/events');
    setApiBase('');
  });

  it('streams tokens cleanly into chatStore and tracks reasoning trace', () => {
    const chat = useChatStore.getState();
    chat.clearMessages();
    chat.addMessage({role: 'user', content: 'Hello EDITH'});
    chat.addMessage({role: 'assistant', content: '', isStreaming: true});
    chat.appendStreamToken('Online ');
    chat.appendStreamToken('Boss.');
    chat.finishStreaming();

    const msgs = useChatStore.getState().messages;
    expect(msgs).toHaveLength(2);
    expect(msgs[1].content).toBe('Online Boss.');
    expect(msgs[1].isStreaming).toBe(false);

    useTraceStore.getState().pushEvent({
      id: 't1',
      timestamp: new Date().toISOString(),
      time_label: '14:00',
      stage: 'llm',
      status: 'completed',
      title: 'Generated output',
    });
    expect(useTraceStore.getState().events[0].id).toBe('t1');
  });

  it('normalizes phonetic misrecognitions of EDITH', () => {
    expect(normalizeEdithTranscript('hey idiot check git status')).toBe(
      'hey EDITH check git status',
    );
    expect(normalizeEdithTranscript('Hey edit open tasks')).toBe(
      'Hey EDITH open tasks',
    );
  });
});
