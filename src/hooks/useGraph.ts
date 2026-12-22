import { useCallback, useEffect, useRef, useState } from 'react';
import { db, type MeshNoteDB } from '../db/database';
import { analyzeWorkspaceGraph } from '../graph/graphService';
import type { GraphCacheRecord } from '../types/index';

export interface UseGraphOptions {
  customGeminiKey: string | null;
  database?: MeshNoteDB;
}

export function useGraph(options: UseGraphOptions) {
  const database = options.database ?? db;
  const { customGeminiKey } = options;

  const [graphCache, setGraphCache] = useState<GraphCacheRecord | null>(null);
  const [isAnalyzingGraph, setIsAnalyzingGraph] = useState(false);

  const isMountedRef = useRef(true);
  const isAnalyzingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const refreshGraphCache = useCallback(async () => {
    const nextCache = await database.graphCache.get('workspace');
    if (isMountedRef.current) {
      setGraphCache(nextCache ?? null);
    }
  }, [database]);

  const handleAnalyzeGraph = useCallback(async () => {
    if (isAnalyzingRef.current) {
      return;
    }
    isAnalyzingRef.current = true;
    setIsAnalyzingGraph(true);
    try {
      const nextCache = await analyzeWorkspaceGraph(database, {
        customApiKey: customGeminiKey,
      });
      if (isMountedRef.current) {
        setGraphCache(nextCache);
      }
    } finally {
      isAnalyzingRef.current = false;
      if (isMountedRef.current) {
        setIsAnalyzingGraph(false);
      }
    }
  }, [customGeminiKey, database]);

  return {
    graphCache,
    setGraphCache,
    isAnalyzingGraph,
    refreshGraphCache,
    handleAnalyzeGraph,
  };
}
