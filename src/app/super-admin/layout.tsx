import type { Metadata } from "next";
import { SuperAdminAuthProvider } from "@/components/super-admin/SuperAdminAuthProvider";

export const metadata: Metadata = {
  title: "BakBak.ai — Super Admin Portal",
  description: "Multi-organization platform administration and monitoring",
};

export default function SuperAdminLayout({ children }: { children: React.ReactNode }) {
  return <SuperAdminAuthProvider>{children}</SuperAdminAuthProvider>;
}
