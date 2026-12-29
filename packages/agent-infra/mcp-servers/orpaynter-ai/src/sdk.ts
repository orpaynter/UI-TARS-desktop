import { ofetch } from 'ofetch';

export type SdkOpts = { baseUrl: string; token?: string; demo?: boolean };

const NOT_CONNECTED =
  'Not connected to OrPaynter. Set ORPAYNTER_API_BASE and ORPAYNTER_TOKEN, or set ORPAYNTER_DEMO=1 for sample answers.';

export interface RoofAnalysisInput {
  base64Image: string;
  address?: string;
}

export interface DamageType {
  type: string;
  confidence: number;
}

export interface RoofAnalysisResponse {
  /** Present only on sample answers. */
  demo?: true;
  severityScore: number;
  damageTypes: DamageType[];
  notes: string;
}

export interface MaterialEstimateInput {
  severityScore: number;
  roofAreaSqFt?: number;
}

export interface MaterialEstimateResponse {
  /** Present only on sample answers. */
  demo?: true;
  bundles: number;
  underlaymentRolls: number;
  nailsBoxes: number;
  notes: string;
}

export function createAiSdk({ baseUrl, token, demo }: SdkOpts) {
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
    async analyzeRoofImage(
      input: RoofAnalysisInput,
    ): Promise<RoofAnalysisResponse> {
      if (useSample()) {
        return {
          demo: true,
          severityScore: 0.72,
          damageTypes: [
            { type: 'hail', confidence: 0.81 },
            { type: 'wind', confidence: 0.59 },
          ],
          notes: 'Mock analysis',
        };
      }
      return http('/ai/roof/analyze', { method: 'POST', body: input });
    },

    async materialEstimate(
      input: MaterialEstimateInput,
    ): Promise<MaterialEstimateResponse> {
      if (useSample()) {
        const { severityScore, roofAreaSqFt = 2000 } = input;
        const bundles = Math.round(30 + 70 * severityScore);
        return {
          demo: true,
          bundles,
          underlaymentRolls: Math.max(1, Math.round(bundles / 10)),
          nailsBoxes: Math.max(1, Math.round(bundles / 8)),
          notes: `Mock estimate for ~${roofAreaSqFt}sqft roof. The sample ignores roof area.`,
        };
      }
      return http('/ai/roof/materials', { method: 'POST', body: input });
    },
  };
}
