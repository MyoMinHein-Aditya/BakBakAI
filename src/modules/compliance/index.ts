/**
 * Compliance module — opt-out suppression, quiet hours, consent ledger, and audit logging.
 */
export const COMPLIANCE_MODULE = "compliance" as const;

export {
  createComplianceService,
  createPrismaComplianceRepository,
  type ComplianceRepository,
  type ComplianceService,
  type OptOutRecord,
} from "@/modules/compliance/compliance.service";
