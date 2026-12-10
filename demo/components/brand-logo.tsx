/** The Agents OS mark: the sidebar's header and the login page */
export function BrandLogo({ className }: { className?: string }) {
  return (
    <svg
      version="1.2"
      baseProfile="tiny"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 705 369.8"
      overflow="visible"
      aria-hidden="true"
      className={className}
    >
      <polygon fill="#1C75BC" points="245.8,0 134.6,0 0,369.8 111.3,369.8 " />
      <polygon fill="#1C75BC" points="385.9,369.8 274.7,369.8 140.1,0 251.3,0 " />
      <polygon fill="#1C75BC" points="564.9,369.8 453.6,369.8 319,0 430.3,0 " />
      <polygon fill="#1C75BC" points="705,0 593.7,0 459.1,369.8 570.4,369.8 " />
    </svg>
  );
}
