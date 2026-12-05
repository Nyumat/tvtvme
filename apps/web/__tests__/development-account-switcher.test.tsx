import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  local: true,
  accounts: vi.fn(),
  switchAccount: vi.fn(),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ data: { user: { id: "ada-id" } } }),
}));
vi.mock("@/lib/auth/local-development", () => ({
  isLoopbackHostname: () => mocks.local,
}));
vi.mock("@/app/actions/development-account", () => ({
  getDevelopmentAccounts: mocks.accounts,
  switchDevelopmentAccount: mocks.switchAccount,
}));
vi.mock("@/components/user/profile-avatar", () => ({
  ProfileAvatar: ({ name }: { name: string }) => <span>{name}</span>,
}));

import { DevelopmentAccountSwitcher } from "@/components/auth/development-account-switcher";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.local = true;
  mocks.accounts.mockResolvedValue([
    { id: "ada-id", name: "Ada", email: "ada@example.com", image: null },
  ]);
});
afterEach(cleanup);

it("shows local account avatars", async () => {
  render(<DevelopmentAccountSwitcher />);
  expect(
    await screen.findByRole("button", {
      name: "Sign in as Ada, ada@example.com",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    document.documentElement.style.getPropertyValue(
      "--dev-account-banner-height",
    ),
  ).toBe("");
});

it("does not render or fetch accounts off loopback", async () => {
  mocks.local = false;
  render(<DevelopmentAccountSwitcher />);
  await Promise.resolve();
  expect(
    screen.queryByRole("region", { name: "Development account switcher" }),
  ).toBeNull();
  expect(mocks.accounts).not.toHaveBeenCalled();
});

it("submits typed usernames with Enter without choosing an avatar", async () => {
  render(<DevelopmentAccountSwitcher />);
  await screen.findByRole("button", {
    name: "Sign in as Ada, ada@example.com",
  });
  const input = screen.getByRole("textbox") as HTMLInputElement;
  const form = input.form;
  if (!form) throw new Error("Missing account form");
  const submit = vi
    .spyOn(form, "requestSubmit")
    .mockImplementation(() => undefined);
  fireEvent.change(input, { target: { value: "Grace" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(submit).toHaveBeenCalledWith();
  const data = new FormData(form);
  expect(data.get("username")).toBe("Grace");
  expect(data.get("userId")).toBeNull();
});

it("shows the username and email when an avatar is hovered", async () => {
  const user = userEvent.setup();
  render(<DevelopmentAccountSwitcher />);
  const button = await screen.findByRole("button", {
    name: "Sign in as Ada, ada@example.com",
  });
  await user.hover(button);
  const tip = await screen.findByRole("tooltip");
  expect(tip).toHaveTextContent("Ada");
  expect(tip).toHaveTextContent("ada@example.com");
});

it("submits a typed email without choosing an avatar", async () => {
  render(<DevelopmentAccountSwitcher />);
  await screen.findByRole("button", {
    name: "Sign in as Ada, ada@example.com",
  });
  const input = screen.getByRole("textbox", {
    name: "Username or email to sign in as",
  }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: "ada@example.com" } });
  const form = input.form;
  if (!form) throw new Error("Missing account form");
  const data = new FormData(form);
  expect(data.get("username")).toBe("ada@example.com");
  expect(data.get("userId")).toBeNull();
});
