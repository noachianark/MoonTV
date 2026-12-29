import { DoubanItem, DoubanResult } from './types';

/**
 * TMDB 数据源（服务端专用）。
 *
 * 首页热门与 /douban 分类页原先直连豆瓣非官方接口，在 Vercel 等海外
 * 出口上经常被豆瓣拦截，导致封面/评分整墙加载失败。这里改走 TMDB
 * 官方 API，返回结构仍沿用前端已有的 DoubanItem，前端无需改动。
 *
 * 需要在部署平台配置环境变量 TMDB_API_TOKEN（TMDB 的 API Read
 * Access Token）。也兼容 OuonnkiTV 使用的 OKI_TMDB_API_TOKEN 变量名，
 * 以及旧式 TMDB_API_KEY。Token 只在服务端使用，不要加 NEXT_PUBLIC_ 前缀。
 */

const TMDB_API_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w500';
const TMDB_PAGE_SIZE = 20;

export type TmdbMediaType = 'movie' | 'tv';

interface TmdbListItem {
  id: number;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  poster_path?: string | null;
  vote_average?: number;
  release_date?: string;
  first_air_date?: string;
}

interface TmdbListResponse {
  page: number;
  results: TmdbListItem[];
  total_pages: number;
}

export interface TmdbQuery {
  path: string;
  mediaType: TmdbMediaType;
  params: Record<string, string>;
}

export class TmdbNotConfiguredError extends Error {
  constructor() {
    super(
      '未配置 TMDB_API_TOKEN 环境变量，请在部署平台填入 TMDB 的 API Read Access Token 后重新部署'
    );
    this.name = 'TmdbNotConfiguredError';
  }
}

function getTmdbAuth(): { token?: string; apiKey?: string } {
  const token =
    process.env.TMDB_API_TOKEN || process.env.OKI_TMDB_API_TOKEN || undefined;
  const apiKey = process.env.TMDB_API_KEY || undefined;
  if (!token && !apiKey) {
    throw new TmdbNotConfiguredError();
  }
  return { token, apiKey };
}

async function fetchTmdbPage(
  query: TmdbQuery,
  page: number
): Promise<TmdbListResponse> {
  const { token, apiKey } = getTmdbAuth();
  const url = new URL(`${TMDB_API_BASE}${query.path}`);
  url.searchParams.set('language', 'zh-CN');
  url.searchParams.set('include_adult', 'false');
  url.searchParams.set('page', String(page));
  Object.entries(query.params).forEach(([key, value]) => {
    url.searchParams.set(key, value);
  });
  if (!token && apiKey) {
    url.searchParams.set('api_key', apiKey);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!response.ok) {
      throw new Error(`TMDB 请求失败: HTTP ${response.status}`);
    }
    return (await response.json()) as TmdbListResponse;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function mapTmdbItem(
  item: TmdbListItem,
  mediaType: TmdbMediaType
): DoubanItem | null {
  const title =
    item.title || item.name || item.original_title || item.original_name || '';
  if (!title || !item.poster_path) {
    return null;
  }
  const date = item.release_date || item.first_air_date || '';
  return {
    id: String(item.id),
    title,
    poster: `${TMDB_IMAGE_BASE}${item.poster_path}`,
    rate: item.vote_average ? item.vote_average.toFixed(1) : '',
    year: date.slice(0, 4),
    media_type: mediaType,
  };
}

/**
 * TMDB 每页固定 20 条，前端按 pageStart/pageLimit 偏移分页，
 * 这里跨页拼齐再切片，保持原豆瓣接口的分页语义。
 */
async function fetchTmdbList(
  query: TmdbQuery,
  pageStart: number,
  pageLimit: number
): Promise<DoubanResult> {
  const firstPage = Math.floor(pageStart / TMDB_PAGE_SIZE) + 1;
  const skip = pageStart - (firstPage - 1) * TMDB_PAGE_SIZE;
  const needed = skip + pageLimit;

  const collected: DoubanItem[] = [];
  const seen = new Set<string>();
  let page = firstPage;
  let totalPages = Number.POSITIVE_INFINITY;

  // 最多多翻几页补齐无海报被过滤掉的条目，避免无限请求
  for (
    let i = 0;
    i < 10 && collected.length < needed && page <= totalPages;
    i++
  ) {
    const data = await fetchTmdbPage(query, page);
    totalPages = data.total_pages || page;
    for (const item of data.results || []) {
      const mapped = mapTmdbItem(item, query.mediaType);
      if (mapped && !seen.has(mapped.id)) {
        seen.add(mapped.id);
        collected.push(mapped);
      }
    }
    page += 1;
  }

  return {
    code: 200,
    message: '获取成功',
    list: collected.slice(skip, skip + pageLimit),
  };
}

const MOVIE_LANGUAGE: Record<string, string> = {
  华语: 'zh',
  欧美: 'en|fr|de|es|it',
  韩国: 'ko',
  日本: 'ja',
};

function isoDateDaysAgo(days: number): string {
  const date = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

function buildMovieCategoryQuery(category: string, type: string): TmdbQuery {
  const language = MOVIE_LANGUAGE[type];
  const languageParams: Record<string, string> = language
    ? { with_original_language: language }
    : {};

  switch (category) {
    case '最新':
      // 近半年上映、按热度排，避免纯按日期排出一墙冷门片
      return {
        path: '/discover/movie',
        mediaType: 'movie',
        params: {
          sort_by: 'popularity.desc',
          'primary_release_date.gte': isoDateDaysAgo(180),
          'primary_release_date.lte': isoDateDaysAgo(0),
          'vote_count.gte': '5',
          ...languageParams,
        },
      };
    case '豆瓣高分':
    case 'TMDB高分':
    case '高分':
      return {
        path: '/discover/movie',
        mediaType: 'movie',
        params: {
          sort_by: 'vote_average.desc',
          'vote_count.gte': language ? '300' : '1000',
          ...languageParams,
        },
      };
    case '冷门佳片':
      return {
        path: '/discover/movie',
        mediaType: 'movie',
        params: {
          sort_by: 'vote_average.desc',
          'vote_average.gte': '7.5',
          'vote_count.gte': language ? '50' : '100',
          'vote_count.lte': language ? '500' : '1000',
          ...languageParams,
        },
      };
    case '热门':
    default:
      if (!language) {
        return { path: '/trending/movie/week', mediaType: 'movie', params: {} };
      }
      return {
        path: '/discover/movie',
        mediaType: 'movie',
        params: {
          sort_by: 'popularity.desc',
          'vote_count.gte': '10',
          ...languageParams,
        },
      };
  }
}

function buildTvCategoryQuery(category: string, type: string): TmdbQuery {
  if (category === 'show') {
    // 综艺 ≈ TMDB 的真人秀 + 脱口秀
    const params: Record<string, string> = {
      sort_by: 'popularity.desc',
      with_genres: '10764|10767',
      'vote_count.gte': '5',
    };
    if (type === 'show_domestic') {
      params.with_original_language = 'zh';
    } else if (type === 'show_foreign') {
      params.with_original_language = 'en|ko|ja';
    }
    return { path: '/discover/tv', mediaType: 'tv', params };
  }

  const params: Record<string, string> = {
    sort_by: 'popularity.desc',
    'vote_count.gte': '5',
    // 剧集列表排除新闻/真人秀/脱口秀，综艺有单独分类
    without_genres: '10763,10764,10767',
  };
  switch (type) {
    case 'tv_domestic':
      params.with_original_language = 'zh';
      break;
    case 'tv_american':
      params.with_original_language = 'en';
      params.with_origin_country = 'US';
      break;
    case 'tv_japanese':
      params.with_original_language = 'ja';
      break;
    case 'tv_korean':
      params.with_original_language = 'ko';
      break;
    case 'tv_animation':
      params.with_genres = '16';
      break;
    case 'tv_documentary':
      params.with_genres = '99';
      break;
    default:
      break;
  }
  return { path: '/discover/tv', mediaType: 'tv', params };
}

export function buildCategoryQuery(
  kind: string,
  category: string,
  type: string
): TmdbQuery {
  return kind === 'movie'
    ? buildMovieCategoryQuery(category, type)
    : buildTvCategoryQuery(category, type);
}

const MOVIE_GENRES: Record<string, string> = {
  剧情: '18',
  喜剧: '35',
  动作: '28',
  爱情: '10749',
  科幻: '878',
  动画: '16',
  悬疑: '9648',
  惊悚: '53',
  恐怖: '27',
  犯罪: '80',
  纪录片: '99',
  战争: '10752',
  历史: '36',
  奇幻: '14',
  冒险: '12',
  家庭: '10751',
  音乐: '10402',
  西部: '37',
};

const TV_GENRES: Record<string, string> = {
  剧情: '18',
  喜剧: '35',
  动作: '10759',
  冒险: '10759',
  科幻: '10765',
  奇幻: '10765',
  动画: '16',
  悬疑: '9648',
  犯罪: '80',
  纪录片: '99',
  战争: '10768',
  家庭: '10751',
  儿童: '10762',
  真人秀: '10764',
  脱口秀: '10767',
  综艺: '10764|10767',
};

/**
 * 自定义分类的 query 原先是豆瓣 tag（如「华语」「科幻」）。
 * 能映射成类型/语言的走 discover，其余按关键词搜索兜底。
 */
export function buildTagQuery(type: string, tag: string): TmdbQuery {
  const mediaType: TmdbMediaType = type === 'tv' ? 'tv' : 'movie';

  if (tag === 'top250') {
    return {
      path: '/discover/movie',
      mediaType: 'movie',
      params: {
        sort_by: 'vote_average.desc',
        'vote_count.gte': '2000',
      },
    };
  }

  if (
    ['热门', '最新', '豆瓣高分', 'TMDB高分', '高分', '冷门佳片'].includes(tag)
  ) {
    return mediaType === 'movie'
      ? buildMovieCategoryQuery(tag, '全部')
      : buildTvCategoryQuery('tv', 'tv');
  }

  const language = MOVIE_LANGUAGE[tag] || (tag === '国产' ? 'zh' : undefined);
  if (language) {
    return {
      path: `/discover/${mediaType}`,
      mediaType,
      params: {
        sort_by: 'popularity.desc',
        'vote_count.gte': '10',
        with_original_language: language,
      },
    };
  }

  const genre = (mediaType === 'movie' ? MOVIE_GENRES : TV_GENRES)[tag];
  if (genre) {
    return {
      path: `/discover/${mediaType}`,
      mediaType,
      params: {
        sort_by: 'popularity.desc',
        'vote_count.gte': '50',
        with_genres: genre,
      },
    };
  }

  return {
    path: `/search/${mediaType}`,
    mediaType,
    params: { query: tag },
  };
}

export async function getTmdbCategories(params: {
  kind: string;
  category: string;
  type: string;
  pageLimit?: number;
  pageStart?: number;
}): Promise<DoubanResult> {
  const { kind, category, type, pageLimit = 20, pageStart = 0 } = params;
  return fetchTmdbList(
    buildCategoryQuery(kind, category, type),
    pageStart,
    pageLimit
  );
}

export async function getTmdbList(params: {
  tag: string;
  type: string;
  pageLimit?: number;
  pageStart?: number;
}): Promise<DoubanResult> {
  const { tag, type, pageLimit = 20, pageStart = 0 } = params;
  return fetchTmdbList(buildTagQuery(type, tag), pageStart, pageLimit);
}
