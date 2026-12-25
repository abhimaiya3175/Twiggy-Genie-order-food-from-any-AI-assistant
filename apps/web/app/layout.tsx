import "@fontsource-variable/dm-sans";
import "./style.css";
export const viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
} as const;
export const metadata = {
  title: "Twiggy Genie · Your food assistant",
  description: "A simulated ordering assistant for six Indian cities.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
