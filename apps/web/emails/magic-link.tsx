import { MAGIC_LINK_PREHEADER, SITE_NAME } from "@/lib/constants";
import {
  Body,
  Button,
  Container,
  Head,
  Html,
  Preview,
  Text,
} from "@react-email/components";

interface MagicLinkEmailProps {
  url: string;
  host: string;
  passkeysEnabled?: boolean;
}

export const MagicLinkEmail = ({
  url,
  host: _host,
  passkeysEnabled = false,
}: MagicLinkEmailProps) => {
  return (
    <Html>
      <Head />
      <Preview>{MAGIC_LINK_PREHEADER}</Preview>
      <Body style={main}>
        <Container style={container}>
          <Text style={brand}>{SITE_NAME}</Text>
          <Text style={copy}>
            This link expires in 24 hours and can only be used once.
            {passkeysEnabled
              ? " You can add a passkey for your next visit."
              : null}
          </Text>
          <Button href={url} style={action}>
            Sign in
          </Button>
          <Text style={muted}>
            If you did not request this email, you can ignore it.
          </Text>
        </Container>
      </Body>
    </Html>
  );
};

export default MagicLinkEmail;

const main = {
  backgroundColor: "#ffffff",
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
};

const container = {
  margin: "0 auto",
  maxWidth: "480px",
  padding: "32px 24px",
};

const brand = {
  color: "#111111",
  fontSize: "14px",
  fontWeight: "600",
  margin: "0 0 24px 0",
};

const copy = {
  color: "#333333",
  fontSize: "15px",
  lineHeight: "24px",
  margin: "0 0 20px 0",
};

const action = {
  backgroundColor: "#111111",
  borderRadius: "6px",
  color: "#ffffff",
  fontSize: "15px",
  fontWeight: "600",
  padding: "12px 18px",
};

const muted = {
  color: "#666666",
  fontSize: "13px",
  lineHeight: "20px",
  margin: "24px 0 0 0",
};
