import { useQuery } from '@tanstack/react-query'
import { casesApi, clientsApi, documentsApi } from './endpoints'

export function useClients(search: string, enabled = true) {
  return useQuery({
    queryKey: ['clients', search],
    queryFn: () => clientsApi.list(search),
    enabled,
    staleTime: 60_000,
  })
}

export function useCases(search: string, clientId: number | null, enabled = true) {
  return useQuery({
    queryKey: ['cases', search, clientId],
    queryFn: () => casesApi.list({ search, clientId }),
    enabled,
    staleTime: 60_000,
  })
}

export function useAllDocuments() {
  return useQuery({ queryKey: ['documents', 'all'], queryFn: documentsApi.all, staleTime: 2 * 60_000, gcTime: 30 * 60_000, placeholderData: (prev) => prev })
}

export function useFolderDocuments(kind: 'case' | 'client', id: number) {
  return useQuery({
    queryKey: ['documents', kind, id],
    queryFn: () => (kind === 'case' ? documentsApi.forCase(id) : documentsApi.forClient(id)),
  })
}

export function useRecentScans() {
  return useQuery({
    queryKey: ['scans', 'recent'],
    queryFn: () => documentsApi.scans({}, 0, 5),
    staleTime: 15_000,
  })
}
