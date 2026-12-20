import mark from '../assets/codeon-mark.png'

export function CodeonMark({
  size = 24,
  className,
  alt = '',
}: {
  size?: number
  className?: string
  alt?: string
}) {
  return (
    <img
      src={mark}
      width={size}
      height={size}
      alt={alt}
      className={className}
      draggable={false}
      style={{ display: 'block', flexShrink: 0 }}
    />
  )
}
