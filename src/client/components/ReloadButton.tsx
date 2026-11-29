import { RefreshCw } from 'lucide-react';

interface ReloadButtonProps {
  shouldReload: boolean;
  isReloading: boolean;
  onReload: () => void;
  changeType?: 'file' | 'commit' | 'staging' | null;
  className?: string;
  compact?: boolean;
}

export function ReloadButton({
  shouldReload,
  isReloading,
  onReload,
  changeType,
  className = '',
  compact = false,
}: ReloadButtonProps) {
  if (!shouldReload) {
    return null;
  }

  const getChangeMessage = () => {
    switch (changeType) {
      case 'commit':
        return '检测到新提交';
      case 'staging':
        return '检测到暂存区变化';
      case 'file':
        return '检测到文件变化';
      default:
        return '检测到变化';
    }
  };

  return (
    <button
      onClick={onReload}
      disabled={isReloading}
      className={`
        flex items-center gap-1.5 text-xs rounded-md border ${className} ${
          compact ? 'px-2 py-2' : 'px-3 py-1.5'
        }
        ${
          isReloading
            ? 'bg-github-text-primary text-github-bg-primary border-github-text-primary cursor-not-allowed'
            : 'bg-github-text-primary text-github-bg-primary border-github-text-primary'
        }
      `}
      title={`${getChangeMessage()}，点击刷新`}
      aria-label={compact ? '刷新' : undefined}
    >
      <RefreshCw size={12} className={`${isReloading ? 'animate-spin' : ''}`} />
      {compact ? <span className="sr-only">刷新</span> : '刷新'}
    </button>
  );
}
