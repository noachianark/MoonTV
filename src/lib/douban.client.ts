import { DoubanResult } from './types';

/**
 * 首页热门与分类页数据（客户端入口）。
 *
 * 数据源已由豆瓣切换为 TMDB，统一经服务端 API 获取，
 * TMDB token 只存在服务端环境变量里。函数名沿用旧命名以兼容页面代码。
 */

interface DoubanCategoriesParams {
  kind: 'tv' | 'movie';
  category: string;
  type: string;
  pageLimit?: number;
  pageStart?: number;
}

interface DoubanListParams {
  tag: string;
  type: string;
  pageLimit?: number;
  pageStart?: number;
}

async function fetchFromServer(url: string): Promise<DoubanResult> {
  const response = await fetch(url);
  if (!response.ok) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('globalError', {
          detail: { message: '获取影视数据失败' },
        })
      );
    }
    throw new Error('获取影视数据失败');
  }
  return response.json();
}

export async function getDoubanCategories(
  params: DoubanCategoriesParams
): Promise<DoubanResult> {
  const { kind, category, type, pageLimit = 20, pageStart = 0 } = params;
  const query = new URLSearchParams({
    kind,
    category,
    type,
    limit: String(pageLimit),
    start: String(pageStart),
  });
  return fetchFromServer(`/api/douban/categories?${query.toString()}`);
}

export async function getDoubanList(
  params: DoubanListParams
): Promise<DoubanResult> {
  const { tag, type, pageLimit = 20, pageStart = 0 } = params;
  const query = new URLSearchParams({
    tag,
    type,
    pageSize: String(pageLimit),
    pageStart: String(pageStart),
  });
  return fetchFromServer(`/api/douban?${query.toString()}`);
}
