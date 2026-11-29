export type SiteLanguage = 'en' | 'ja' | 'ko' | 'zh';

export type UsageCommentKey =
  | 'singleCommitDiff'
  | 'compareTwoTargets'
  | 'headCommit'
  | 'specificCommit'
  | 'featureLatestCommit'
  | 'compareWithMain'
  | 'compareBranches'
  | 'compareWorkingAndRemoteMain'
  | 'allUncommitted'
  | 'stagingAreaChanges'
  | 'unstagedOnly'
  | 'reviewPrUrl'
  | 'viewExternalDiffs'
  | 'reviewSavedPatches';

type ShellCommentKey =
  | 'tryNow'
  | 'liveDemo'
  | 'installGlobally'
  | 'installSkills'
  | 'usageExamples';

export const LANGUAGE_OPTIONS: ReadonlyArray<{ code: SiteLanguage; label: string }> = [
  { code: 'en', label: 'EN' },
  { code: 'ja', label: 'JA' },
  { code: 'ko', label: 'KO' },
  { code: 'zh', label: 'ZH' },
];

const SUPPORTED_LANGUAGE_CODES = new Set<SiteLanguage>(
  LANGUAGE_OPTIONS.map((option) => option.code),
);

export const resolveSiteLanguage = (
  languageTags: readonly string[],
  fallback: SiteLanguage = 'en',
): SiteLanguage => {
  for (const languageTag of languageTags) {
    const languageCode = languageTag.toLowerCase().split('-', 1)[0];
    if (SUPPORTED_LANGUAGE_CODES.has(languageCode as SiteLanguage)) {
      return languageCode as SiteLanguage;
    }
  }

  return fallback;
};

export const HERO_TEXT: Record<
  SiteLanguage,
  { catchCopy: string; description: readonly [string, string] }
> = {
  en: {
    catchCopy: 'Code review, visible and extensible.',
    description: [
      'GitHub-style local diff review with pluggable AI agents.',
      'Review changes, run review agents, and hand comments to any fix agent.',
    ],
  },
  ja: {
    catchCopy: '見える、拡張できるコードレビュー。',
    description: [
      'プラグイン可能なAI Agentを備えたローカルdiffレビュー。',
      'コメント、Review Agent、Fix Agent連携を1つの画面で。',
    ],
  },
  ko: {
    catchCopy: '보이고 확장 가능한 코드 리뷰.',
    description: [
      '플러그형 AI Agent를 갖춘 로컬 diff 리뷰 워크벤치.',
      '리뷰, 코멘트, Review/Fix Agent 연동을 한 화면에서.',
    ],
  },
  zh: {
    catchCopy: '可视化、可扩展的本地代码审查工作台。',
    description: [
      'GitHub 风格 diff、评论线程、Review Agent 与 Fix Agent 可插拔接入。',
      '既能快速试用，也能作为开源项目接入任意团队 Agent。',
    ],
  },
};

export const SHELL_COMMENT_TEXT: Record<SiteLanguage, Record<ShellCommentKey, string>> = {
  en: {
    tryNow: 'Try it now — no install required',
    liveDemo: "Here's what you'll see ↓",
    installGlobally: 'Or install globally',
    installSkills: 'Configure agent adapters',
    usageExamples: 'Usage examples',
  },
  ja: {
    tryNow: '今すぐ試す — インストール不要',
    liveDemo: '表示される画面 ↓',
    installGlobally: 'またはグローバルにインストール',
    installSkills: 'Agentアダプターを設定',
    usageExamples: '使用例',
  },
  ko: {
    tryNow: '지금 바로 사용해 보기 — 설치 불필요',
    liveDemo: '표시되는 화면 ↓',
    installGlobally: '또는 전역 설치',
    installSkills: 'Agent 어댑터 설정',
    usageExamples: '사용 예시',
  },
  zh: {
    tryNow: '立即试用 — 无需安装',
    liveDemo: '你会看到的画面 ↓',
    installGlobally: '或全局安装',
    installSkills: '配置 Agent 适配器',
    usageExamples: '使用示例',
  },
};

export const USAGE_COMMENT_TEXT: Record<SiteLanguage, Record<UsageCommentKey, string>> = {
  en: {
    singleCommitDiff: 'view single commit diff',
    compareTwoTargets: 'compare two commits/branches',
    headCommit: 'HEAD (latest) commit',
    specificCommit: 'specific commit',
    featureLatestCommit: 'latest commit on feature branch',
    compareWithMain: 'compare with main branch',
    compareBranches: 'compare branches',
    compareWorkingAndRemoteMain: 'compare working directory with remote main',
    allUncommitted: 'all uncommitted changes (staging area + unstaged)',
    stagingAreaChanges: 'staging area changes',
    unstagedOnly: 'unstaged changes only',
    reviewPrUrl: 'review GitHub pull request URL',
    viewExternalDiffs: 'view diffs from other tools',
    reviewSavedPatches: 'review saved patches',
  },
  ja: {
    singleCommitDiff: '単一コミットの差分を表示',
    compareTwoTargets: '2つのコミット/ブランチを比較',
    headCommit: 'HEAD（最新）コミット',
    specificCommit: '特定のコミット',
    featureLatestCommit: 'featureブランチの最新コミット',
    compareWithMain: 'mainブランチと比較',
    compareBranches: 'ブランチ同士を比較',
    compareWorkingAndRemoteMain: '作業ディレクトリとリモートmainを比較',
    allUncommitted: '未コミット変更すべて（staging + unstaged）',
    stagingAreaChanges: 'ステージング済みの変更',
    unstagedOnly: 'unstaged変更のみ',
    reviewPrUrl: 'GitHub Pull Request URLをレビュー',
    viewExternalDiffs: '他ツールの差分を表示',
    reviewSavedPatches: '保存したパッチをレビュー',
  },
  ko: {
    singleCommitDiff: '단일 커밋 diff 보기',
    compareTwoTargets: '두 커밋/브랜치 비교',
    headCommit: 'HEAD(최신) 커밋',
    specificCommit: '특정 커밋',
    featureLatestCommit: 'feature 브랜치의 최신 커밋',
    compareWithMain: 'main 브랜치와 비교',
    compareBranches: '브랜치끼리 비교',
    compareWorkingAndRemoteMain: '작업 디렉터리와 원격 main 비교',
    allUncommitted: '미커밋 변경 전체(staging + unstaged)',
    stagingAreaChanges: '스테이징 영역 변경',
    unstagedOnly: 'unstaged 변경만',
    reviewPrUrl: 'GitHub Pull Request URL 리뷰',
    viewExternalDiffs: '다른 도구의 diff 보기',
    reviewSavedPatches: '저장된 패치 리뷰',
  },
  zh: {
    singleCommitDiff: '查看单个提交差异',
    compareTwoTargets: '比较两个提交/分支',
    headCommit: 'HEAD（最新）提交',
    specificCommit: '指定提交',
    featureLatestCommit: 'feature 分支最新提交',
    compareWithMain: '与 main 分支比较',
    compareBranches: '比较分支',
    compareWorkingAndRemoteMain: '比较工作区与远程 main',
    allUncommitted: '所有未提交更改（staging + unstaged）',
    stagingAreaChanges: '暂存区更改',
    unstagedOnly: '仅 unstaged 更改',
    reviewPrUrl: '评审 GitHub Pull Request URL',
    viewExternalDiffs: '查看来自其他工具的差异',
    reviewSavedPatches: '评审已保存的补丁',
  },
};
