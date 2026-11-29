import { X } from 'lucide-react';
import { useEffect } from 'react';
import { useHotkeys, useHotkeysContext } from 'react-hotkeys-hook';

interface HelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function HelpModal({ isOpen, onClose }: HelpModalProps) {
  const { enableScope, disableScope } = useHotkeysContext();

  // Handle Escape key to close modal
  useHotkeys('escape', () => onClose(), { enabled: isOpen }, [onClose, isOpen]);

  // Manage scopes when modal opens/closes
  useEffect(() => {
    if (isOpen) {
      // Disable navigation scope when help modal is open
      disableScope('navigation');
    } else {
      // Re-enable navigation scope when modal closes
      enableScope('navigation');
    }

    return () => {
      // Cleanup: ensure navigation scope is enabled
      enableScope('navigation');
    };
  }, [isOpen, enableScope, disableScope]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-github-bg-primary border border-github-border rounded-lg shadow-lg max-w-4xl w-full mx-4 max-h-[80vh] overflow-y-auto">
        <div className="sticky top-0 bg-github-bg-primary border-b border-github-border px-6 py-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-github-text-primary">键盘快捷键</h2>
          <button
            onClick={onClose}
            className="text-github-text-secondary hover:text-github-text-primary transition-colors"
            aria-label="关闭快捷键帮助"
          >
            <X size={20} />
          </button>
        </div>

        <div className="px-6 py-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section>
            <h3 className="text-sm font-semibold text-github-text-primary mb-2">行导航</h3>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <div className="flex gap-2">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    j
                  </kbd>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    ↓
                  </kbd>
                </div>
                <span className="text-github-text-secondary">下一行</span>
              </div>
              <div className="flex justify-between text-sm">
                <div className="flex gap-2">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    k
                  </kbd>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    ↑
                  </kbd>
                </div>
                <span className="text-github-text-secondary">上一行</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-github-text-primary mb-2">文件导航</h3>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  ]
                </kbd>
                <span className="text-github-text-secondary">下一个文件</span>
              </div>
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  [
                </kbd>
                <span className="text-github-text-secondary">上一个文件</span>
              </div>
              <div className="flex justify-between text-sm">
                <div className="flex items-center gap-1">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    Shift
                  </kbd>
                  <span className="text-github-text-muted">+</span>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    [
                  </kbd>
                </div>
                <span className="text-github-text-secondary">跳到第一个文件</span>
              </div>
              <div className="flex justify-between text-sm">
                <div className="flex items-center gap-1">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    Shift
                  </kbd>
                  <span className="text-github-text-muted">+</span>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    ]
                  </kbd>
                </div>
                <span className="text-github-text-secondary">跳到最后一个文件</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-github-text-primary mb-2">变更块导航</h3>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  n
                </kbd>
                <span className="text-github-text-secondary">下一个变更块（新增/删除行）</span>
              </div>
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  p
                </kbd>
                <span className="text-github-text-secondary">上一个变更块（新增/删除行）</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-github-text-primary mb-2">评论导航</h3>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  N
                </kbd>
                <span className="text-github-text-secondary">下一条评论</span>
              </div>
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  P
                </kbd>
                <span className="text-github-text-secondary">上一条评论</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-github-text-primary mb-2">
              左右侧导航（左右对比模式）
            </h3>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <div className="flex gap-2">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    h
                  </kbd>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    ←
                  </kbd>
                </div>
                <span className="text-github-text-secondary">聚焦左侧</span>
              </div>
              <div className="flex justify-between text-sm">
                <div className="flex gap-2">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    l
                  </kbd>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    →
                  </kbd>
                </div>
                <span className="text-github-text-secondary">聚焦右侧</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-github-text-primary mb-2">评论管理</h3>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <div className="flex items-center gap-1">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    Shift
                  </kbd>
                  <span className="text-github-text-muted">+</span>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    L
                  </kbd>
                </div>
                <span className="text-github-text-secondary">查看全部评论</span>
              </div>
              <div className="flex justify-between text-sm">
                <div className="flex items-center gap-1">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    Shift
                  </kbd>
                  <span className="text-github-text-muted">+</span>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    C
                  </kbd>
                </div>
                <span className="text-github-text-secondary">复制全部评论提示词</span>
              </div>
              <div className="flex justify-between text-sm">
                <div className="flex items-center gap-1">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    Shift
                  </kbd>
                  <span className="text-github-text-muted">+</span>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    D
                  </kbd>
                </div>
                <span className="text-github-text-secondary">删除全部评论</span>
              </div>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-github-text-primary mb-2">操作</h3>
            <div className="space-y-1">
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  v
                </kbd>
                <span className="text-github-text-secondary">
                  切换当前（或鼠标悬停）文件的审查状态
                </span>
              </div>
              <div className="flex justify-between gap-4 text-sm">
                <div className="flex items-center gap-1">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    Shift
                  </kbd>
                  <span className="text-github-text-muted">+</span>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    V
                  </kbd>
                </div>
                <span className="text-github-text-secondary text-right">
                  标记文件为已审查并跳到下一个未审查文件
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <div className="flex items-center gap-1">
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    Shift
                  </kbd>
                  <span className="text-github-text-muted">+</span>
                  <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                    R
                  </kbd>
                </div>
                <span className="text-github-text-secondary">检测到变化时刷新差异</span>
              </div>
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  c
                </kbd>
                <span className="text-github-text-secondary">在当前行添加评论</span>
              </div>
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  .
                </kbd>
                <span className="text-github-text-secondary">
                  Move cursor to center of viewport
                </span>
              </div>
              <div className="flex justify-between text-sm">
                <kbd className="px-2 py-1 bg-github-bg-tertiary border border-github-border rounded text-github-text-primary font-mono">
                  ?
                </kbd>
                <span className="text-github-text-secondary">显示/隐藏此帮助</span>
              </div>
            </div>
          </section>

          <div className="pt-4 border-t border-github-border lg:col-span-2">
            <p className="text-xs text-github-text-secondary">
              在输入框中输入时，快捷键会暂时停用。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
