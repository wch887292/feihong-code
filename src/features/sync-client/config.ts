/**
 * 虹启智 Code (对标 Muse Code · 自研内核)
 * 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人：吴赐虹
 *
 * sync-client 配置读取：从环境变量加载同步客户端配置
 */

import { SyncClientConfig } from './sync-client.types';

const defaultConfig: SyncClientConfig = {
  url: process.env.FHCODE_SYNC_URL ?? '',
  token: process.env.FHCODE_SYNC_TOKEN ?? '',
  enabled: process.env.FHCODE_SYNC_ENABLED === 'true',
  interval: Number(process.env.FHCODE_SYNC_INTERVAL) || 60000,
};

export function loadSyncConfig(): SyncClientConfig {
  return {
    ...defaultConfig,
    enabled: defaultConfig.enabled ?? false,
    interval: defaultConfig.interval || 60000,
  };
}
