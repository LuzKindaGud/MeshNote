import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { FolderRecord, NoteRecord } from '../../types/index';
import {
  MarkdownEditor,
  toggleMarkdownChecklistItem,
} from '../MarkdownEditor';

function makeFolder(overrides: Partial<FolderRecord> = {}): FolderRecord {
  return {
    id: overrides.id ?? 'folder-1',
    name: overrides.name ?? 'Nghiên cứu',
    parentId: null,
    updatedAt: overrides.updatedAt ?? 1_700_000_000_000,
    updatedBy: 'dev-1',
    deletedAt: overrides.deletedAt ?? null,
    syncStatus: overrides.syncStatus ?? 'local',
    lastMailboxUpdatedAt: null,
  };
}

function makeNote(overrides: Partial<NoteRecord> = {}): NoteRecord {
  return {
    id: overrides.id ?? 'note-1',
    folderId: overrides.folderId ?? null,
    title: overrides.title ?? 'Ghi chú biên tập',
    content: overrides.content ?? '',
    tags: overrides.tags ?? [],
    version: overrides.version ?? 1,
    contentHash: overrides.contentHash ?? 'hash-1',
    baseHash: overrides.baseHash ?? null,
    ancestorHashes: overrides.ancestorHashes ?? [],
    lastMailboxHash: overrides.lastMailboxHash ?? null,
    updatedAt: overrides.updatedAt ?? new Date(2026, 3, 15).getTime(),
    updatedBy: 'dev-1',
    deletedAt: overrides.deletedAt ?? null,
    syncStatus: overrides.syncStatus ?? 'local',
  };
}

describe('toggleMarkdownChecklistItem', () => {
  it('toggles unchecked item to checked and checked items (x/X) back to unchecked', () => {
    const source = '- [ ] Việc 1\n- [x] Việc 2\n- [X] Việc 3';
    expect(toggleMarkdownChecklistItem(source, 0)).toBe(
      '- [x] Việc 1\n- [x] Việc 2\n- [X] Việc 3'
    );
    expect(toggleMarkdownChecklistItem(source, 1)).toBe(
      '- [ ] Việc 1\n- [ ] Việc 2\n- [X] Việc 3'
    );
    expect(toggleMarkdownChecklistItem(source, 2)).toBe(
      '- [ ] Việc 1\n- [x] Việc 2\n- [ ] Việc 3'
    );
  });

  it('supports *, + bullets and indented nested items', () => {
    const source = '* [ ] Mục sao\n  + [x] Mục con\n+ [ ] Mục cộng';
    expect(toggleMarkdownChecklistItem(source, 0)).toBe(
      '* [x] Mục sao\n  + [x] Mục con\n+ [ ] Mục cộng'
    );
    expect(toggleMarkdownChecklistItem(source, 1)).toBe(
      '* [ ] Mục sao\n  + [ ] Mục con\n+ [ ] Mục cộng'
    );
    expect(toggleMarkdownChecklistItem(source, 2)).toBe(
      '* [ ] Mục sao\n  + [x] Mục con\n+ [x] Mục cộng'
    );
  });

  it('ignores checklist syntax inside backtick and tilde fenced code blocks', () => {
    const source = [
      '```markdown',
      '- [ ] Không được đếm 1',
      '```',
      '- [ ] Việc thật 0',
      '~~~',
      '* [ ] Không được đếm 2',
      '~~~',
      '- [x] Việc thật 1',
    ].join('\n');

    expect(toggleMarkdownChecklistItem(source, 0)).toContain(
      '- [ ] Không được đếm 1\n```\n- [x] Việc thật 0'
    );
    expect(toggleMarkdownChecklistItem(source, 1)).toContain(
      '* [ ] Không được đếm 2\n~~~\n- [ ] Việc thật 1'
    );
  });

  it('preserves CRLF line endings and spacing', () => {
    const source = '- [ ]   Có khoảng trắng\r\n- [x] Dòng hai\r\n';
    expect(toggleMarkdownChecklistItem(source, 0)).toBe(
      '- [x]   Có khoảng trắng\r\n- [x] Dòng hai\r\n'
    );
  });

  it('returns content unchanged for out-of-range or invalid indices', () => {
    const source = '- [ ] Chỉ có một mục';
    expect(toggleMarkdownChecklistItem(source, -1)).toBe(source);
    expect(toggleMarkdownChecklistItem(source, 1)).toBe(source);
    expect(toggleMarkdownChecklistItem(source, 99)).toBe(source);
    expect(toggleMarkdownChecklistItem(source, Number.NaN)).toBe(source);
  });
});

describe('MarkdownEditor editorial & mobile UI', () => {
  it('renders interactive clickable checkboxes in Preview mode and calls onChange', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const initialContent = [
      '```md',
      '- [ ] Ví dụ trong code block',
      '```',
      '',
      '- [ ] Mua cà phê',
      '- [x] Viết báo cáo',
    ].join('\n');

    function Harness() {
      const [note, setNote] = useState<NoteRecord>(
        makeNote({ id: 'n-check', content: initialContent })
      );
      return (
        <MarkdownEditor
          note={note}
          folders={[makeFolder()]}
          onChange={(id, patch) => {
            onChange(id, patch);
            setNote((prev) => ({ ...prev, ...patch }));
          }}
          onDelete={vi.fn()}
        />
      );
    }

    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Xem trước' }));

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).not.toBeDisabled();
    expect(checkboxes[0]).not.toBeChecked();
    expect(checkboxes[1]).not.toBeDisabled();
    expect(checkboxes[1]).toBeChecked();

    await user.click(checkboxes[0]);
    expect(onChange).toHaveBeenLastCalledWith('n-check', {
      content: [
        '```md',
        '- [ ] Ví dụ trong code block',
        '```',
        '',
        '- [x] Mua cà phê',
        '- [x] Viết báo cáo',
      ].join('\n'),
    });
    expect(screen.getAllByRole('checkbox')[0]).toBeChecked();

    await user.click(screen.getAllByRole('checkbox')[1]);
    expect(onChange).toHaveBeenLastCalledWith('n-check', {
      content: [
        '```md',
        '- [ ] Ví dụ trong code block',
        '```',
        '',
        '- [x] Mua cà phê',
        '- [ ] Viết báo cáo',
      ].join('\n'),
    });
    expect(screen.getAllByRole('checkbox')[1]).not.toBeChecked();
  });

  it('renders editorial blockquote styling in Preview mode', async () => {
    const user = userEvent.setup();
    render(
      <MarkdownEditor
        note={makeNote({
          content: '> Ghi chú đơn giản giúp suy nghĩ sáng rõ hơn.',
        })}
        folders={[]}
        onChange={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Xem trước' }));
    const quoteText = screen.getByText(
      'Ghi chú đơn giản giúp suy nghĩ sáng rõ hơn.'
    );
    const blockquote = quoteText.closest('blockquote');
    expect(blockquote).not.toBeNull();
    expect(blockquote?.className).toContain('border-l-[3px]');
    expect(blockquote?.className).toContain('border-[var(--accent)]');
    expect(blockquote?.className).toContain('rounded-r-xl');
    expect(blockquote?.className).toContain('italic');
  });

  it('appends checklist and quote from Mobile Quick Block Insert bar and switches from preview to edit', async () => {
    const user = userEvent.setup();

    function Harness() {
      const [note, setNote] = useState<NoteRecord>(
        makeNote({ id: 'n-quick', content: 'Đoạn mở đầu' })
      );
      return (
        <MarkdownEditor
          note={note}
          folders={[]}
          onChange={(_id, patch) => setNote((prev) => ({ ...prev, ...patch }))}
          onDelete={vi.fn()}
        />
      );
    }

    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Xem trước' }));
    expect(screen.queryByLabelText('Nội dung Markdown')).not.toBeInTheDocument();

    const insertBar = screen.getByRole('group', { name: 'Chèn khối nhanh' });
    await user.click(within(insertBar).getByRole('button', { name: 'Chèn checklist' }));

    const textarea = screen.getByLabelText(
      'Nội dung Markdown'
    ) as HTMLTextAreaElement;
    expect(textarea).toBeInTheDocument();
    expect(textarea.value).toBe('Đoạn mở đầu\n- [ ] ');

    await user.click(screen.getByRole('button', { name: 'Xem trước' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Chèn khối nhanh' })).getByRole(
        'button',
        { name: 'Chèn trích dẫn' }
      )
    );

    const updatedTextarea = screen.getByLabelText(
      'Nội dung Markdown'
    ) as HTMLTextAreaElement;
    expect(updatedTextarea.value).toBe('Đoạn mở đầu\n- [ ] \n> ');
  });

  it('renders centered mobile editorial metadata with formatted date, folder select, pastel tags, and circular back button', () => {
    const onBackMobile = vi.fn();
    render(
      <MarkdownEditor
        note={makeNote({
          title: 'Kế hoạch học tập',
          tags: ['ui', 'p2p'],
          updatedAt: new Date(2026, 3, 15).getTime(),
          folderId: 'folder-1',
        })}
        folders={[makeFolder({ id: 'folder-1', name: 'Nghiên cứu' })]}
        onChange={vi.fn()}
        onDelete={vi.fn()}
        onBackMobile={onBackMobile}
      />
    );

    const backButton = screen.getByRole('button', {
      name: 'Quay lại danh sách',
    });
    expect(backButton.className).toContain('rounded-full');
    expect(backButton.className).toContain('btn-press');

    const titleInput = screen.getByLabelText('Tiêu đề ghi chú');
    expect(titleInput.className).toContain('text-center');
    expect(titleInput.className).toContain('md:text-left');

    expect(screen.getByText('15/04/2026')).toBeInTheDocument();
    expect(screen.getByLabelText('Thư mục')).toHaveValue('folder-1');

    const tagBadge = screen.getByText('ui').parentElement;
    expect(tagBadge?.getAttribute('style')).toContain('--tag-pastel-');
  });
});
