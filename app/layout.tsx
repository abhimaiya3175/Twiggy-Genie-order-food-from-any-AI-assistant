import "./style.css";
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
