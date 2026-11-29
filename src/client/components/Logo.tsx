interface LogoProps {
  style?: React.CSSProperties;
}

export function Logo({ style }: LogoProps) {
  const height = typeof style?.height === 'number' ? style.height : style?.height || '22px';

  return (
    <span
      style={style}
      className="inline-flex items-center gap-2 font-semibold tracking-tight text-github-text-secondary"
      aria-label="CodeEye"
      role="img"
    >
      <img src="/favicon.png" alt="" style={{ height, width: height }} className="rounded-md" />
      <span style={{ lineHeight: height }}>CodeEye</span>
    </span>
  );
}
