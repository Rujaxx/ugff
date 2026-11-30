import { redirect } from "next/navigation";

// Signed-in members land on their home; the shell layout sends everyone else to the login page.
export default function Root() {
  redirect("/dashboard");
}
