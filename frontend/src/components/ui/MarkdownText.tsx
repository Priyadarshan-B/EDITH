import React from 'react';
import {Platform, StyleSheet, Text, TextStyle, View} from 'react-native';
import {Colors, Radii} from '../../theme/tokens';

/**
 * Lightweight Markdown for chat replies (no dependency): headings, bullet & numbered lists,
 * fenced code blocks, **bold**, *italic* and `inline code`. Unknown syntax is shown as plain text.
 */

type Block =
  | {kind: 'p'; text: string}
  | {kind: 'h'; level: number; text: string}
  | {kind: 'li'; marker: string; text: string; indent: number}
  | {kind: 'code'; text: string};

function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) {
      blocks.push({kind: 'p', text: para.join('\n')});
      para = [];
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      blocks.push({kind: 'code', text: code.join('\n')});
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      blocks.push({kind: 'h', level: h[1].length, text: h[2]});
      continue;
    }
    const li = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      flush();
      const marker = /\d/.test(li[2]) ? li[2] : '•';
      blocks.push({kind: 'li', marker, text: li[3], indent: Math.min(3, Math.floor(li[1].length / 2))});
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}

/** Inline **bold**, *italic*, `code`. */
function renderInline(text: string, base: TextStyle, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*|__[^_]+__)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${n++}`;
    if (tok.startsWith('**') || tok.startsWith('__')) {
      out.push(
        <Text key={key} style={[base, styles.bold]}>
          {tok.slice(2, -2)}
        </Text>,
      );
    } else if (tok.startsWith('`')) {
      out.push(
        <Text key={key} style={styles.inlineCode}>
          {tok.slice(1, -1)}
        </Text>,
      );
    } else {
      out.push(
        <Text key={key} style={[base, styles.italic]}>
          {tok.slice(1, -1)}
        </Text>,
      );
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export const MarkdownText: React.FC<{text: string; style?: TextStyle}> = ({text, style}) => {
  const base: TextStyle = StyleSheet.flatten([styles.base, style]);
  const blocks = parseBlocks(text);
  if (blocks.length === 0) return null;
  return (
    <View style={styles.wrap}>
      {blocks.map((b, i) => {
        const key = `b${i}`;
        if (b.kind === 'code') {
          return (
            <View key={key} style={styles.codeBlock}>
              <Text selectable style={styles.codeText}>
                {b.text}
              </Text>
            </View>
          );
        }
        if (b.kind === 'h') {
          return (
            <Text key={key} selectable style={[base, styles.heading, b.level <= 2 && styles.headingLg]}>
              {renderInline(b.text, base, key)}
            </Text>
          );
        }
        if (b.kind === 'li') {
          return (
            <View key={key} style={[styles.liRow, {paddingLeft: b.indent * 14}]}>
              <Text style={[base, styles.liMarker]}>{b.marker}</Text>
              <Text selectable style={[base, styles.liText]}>
                {renderInline(b.text, base, key)}
              </Text>
            </View>
          );
        }
        return (
          <Text key={key} selectable style={base}>
            {renderInline(b.text, base, key)}
          </Text>
        );
      })}
    </View>
  );
};

const mono = Platform.select({ios: 'Menlo', android: 'monospace', default: 'monospace'});

const styles = StyleSheet.create({
  wrap: {gap: 6},
  base: {fontSize: 14, lineHeight: 21, color: Colors.textPrimary},
  bold: {fontWeight: '700', color: Colors.textPrimary},
  italic: {fontStyle: 'italic'},
  heading: {fontWeight: '700', marginTop: 2},
  headingLg: {fontSize: 15.5},
  liRow: {flexDirection: 'row', gap: 8},
  liMarker: {color: Colors.teal, minWidth: 14},
  liText: {flex: 1},
  inlineCode: {
    fontFamily: mono,
    fontSize: 12.5,
    color: Colors.cyan,
    backgroundColor: Colors.bgInput,
  },
  codeBlock: {
    backgroundColor: Colors.bgInput,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    padding: 10,
  },
  codeText: {fontFamily: mono, fontSize: 12.5, lineHeight: 18, color: Colors.textSecondary},
});
