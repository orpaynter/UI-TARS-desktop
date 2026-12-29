import { ofetch } from 'ofetch';

export type SdkOpts = { baseUrl: string; token?: string; demo?: boolean };

const NOT_CONNECTED =
  'Not connected to OrPaynter. Set ORPAYNTER_API_BASE and ORPAYNTER_TOKEN, or set ORPAYNTER_DEMO=1 for sample answers.';

export interface CreateClaimInput {
  projectId: string;
  policyNumber: string;
  lossDate: string;
  description?: string;
}

export interface ClaimResponse {
  /** Present only on sample answers. */
  demo?: true;
  id: string;
  status: string;
  projectId: string;
  policyNumber: string;
  lossDate: string;
  createdAt?: string;
}

export interface ClaimStatusResponse {
  /** Present only on sample answers. */
  demo?: true;
  id: string;
  status: string;
  updatedAt?: string;
  notes?: string;
}

export interface ExportResponse {
  /** Present only on sample answers. */
  demo?: true;
  url: string;
  format: string;
  expiresAt?: string;
}

export function createClaimsSdk({ baseUrl, token, demo }: SdkOpts) {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (token) headers['authorization'] = `Bearer ${token}`;

  const http = ofetch.create({ baseURL: baseUrl, headers });

  // Sample answers look like real ones, so they are opt-in and always labelled.
  const useSample = (): boolean => {
    if (baseUrl) return false;
    if (!demo) throw new Error(NOT_CONNECTED);
    return true;
  };

  return {
    async createClaim(input: CreateClaimInput): Promise<ClaimResponse> {
      if (useSample()) {
        return {
          demo: true,
          id: `clm_mock_${Date.now()}`,
          status: 'created',
          ...input,
          createdAt: new Date().toISOString(),
        };
      }
      return http('/claims', { method: 'POST', body: input });
    },

    async getClaimStatus(claimId: string): Promise<ClaimStatusResponse> {
      if (useSample()) {
        return {
          demo: true,
          id: claimId,
          status: 'pending_review',
          updatedAt: new Date().toISOString(),
          notes: 'Mock status',
        };
      }
      return http(`/claims/${encodeURIComponent(claimId)}`);
    },

    async exportPacket(
      claimId: string,
      format: 'pdf' | 'zip',
    ): Promise<ExportResponse> {
      if (useSample()) {
        return {
          demo: true,
          url: `https://example.com/mock/${claimId}.${format}`,
          format,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        };
      }
      return http(`/claims/${encodeURIComponent(claimId)}/export`, {
        query: { format },
      });
    },
  };
}
