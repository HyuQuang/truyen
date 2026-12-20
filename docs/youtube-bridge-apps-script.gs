/**
 * HYU MULTIVERSE — CẦU NỐI YOUTUBE VĨNH VIỄN (GOOGLE APPS SCRIPT)
 * Chạy 100% trong tài khoản Google của chính bạn — KHÔNG cần xác minh App, KHÔNG hết hạn 1 tiếng!
 *
 * HƯỚNG DẪN CÀI 1 LẦN DUY NHẤT (~1 PHÚT):
 * 1. Vào https://script.google.com -> Dự án mới -> Xóa code cũ và dán toàn bộ code này.
 * 2. Đổi SECRET_PIN bên dưới thành mã bí mật bạn muốn (nhập khớp vào web Hyu Multiverse).
 * 3. Cột trái chọn "Dịch vụ" (Services +) -> Thêm "YouTube Data API v3" -> Bấm Thêm.
 * 4. Góc phải bấm "Triển khai" (Deploy) -> "Tùy chọn triển khai mới" -> chọn "Ứng dụng web" (Web app):
 *      - Thực thi dưới danh nghĩa (Execute as): Tôi (Me)
 *      - Ai có quyền truy cập (Who has access): Bất kỳ ai (Anyone)
 * 5. Cấp quyền 1 lần cho tài khoản của bạn -> Copy URL ứng dụng web (.../exec) dán vào web!
 */

const SECRET_PIN = 'THAY_MA_PIN_CUA_BAN_O_DAY';

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);

    if (!body || body.secret !== SECRET_PIN) {
      return jsonOut({ ok: false, error: 'Sai Mã PIN bí mật (Unauthorized).' });
    }

    const action = body.action || '';

    if (action === 'ping') {
      const chRes = YouTube.Channels.list('snippet,contentDetails', { mine: true });
      const ch = (chRes.items && chRes.items[0]) || null;
      return jsonOut({
        ok: true,
        channelTitle: ch && ch.snippet ? ch.snippet.title : 'Tài khoản YouTube',
        channelId: ch ? ch.id : '',
        likesPlaylistId: (ch && ch.contentDetails && ch.contentDetails.relatedPlaylists && ch.contentDetails.relatedPlaylists.likes) || 'LL'
      });
    }

    if (action === 'addToPlaylist') {
      const playlistId = String(body.playlistId || '').trim();
      const videoId = String(body.videoId || '').trim();
      if (!playlistId || !videoId) {
        return jsonOut({ ok: false, error: 'Thiếu playlistId hoặc videoId.' });
      }
      if (playlistId === 'WL') {
        return jsonOut({ ok: false, error: 'YouTube API không cho phép thêm vào danh sách Xem sau (WL).' });
      }
      if (playlistId === 'LL') {
        YouTube.Videos.rate(videoId, 'like');
        return jsonOut({ ok: true, action: 'liked', videoId: videoId });
      }

      try {
        const dup = YouTube.PlaylistItems.list('id', {
          playlistId: playlistId,
          videoId: videoId,
          maxResults: 1
        });
        if (dup.items && dup.items.length > 0) {
          return jsonOut({ ok: true, alreadyExists: true, itemId: dup.items[0].id });
        }
      } catch (dupErr) {}

      const inserted = YouTube.PlaylistItems.insert({
        snippet: {
          playlistId: playlistId,
          resourceId: { kind: 'youtube#video', videoId: videoId }
        }
      }, 'snippet');

      return jsonOut({ ok: true, alreadyExists: false, itemId: inserted && inserted.id ? inserted.id : '' });
    }

    if (action === 'listPlaylists') {
      let channelTitle = '';
      let channelId = '';
      let likesPlaylistId = 'LL';
      try {
        const chRes = YouTube.Channels.list('snippet,contentDetails', { mine: true });
        if (chRes.items && chRes.items.length > 0) {
          channelTitle = chRes.items[0].snippet.title || '';
          channelId = chRes.items[0].id || '';
          likesPlaylistId = (chRes.items[0].contentDetails && chRes.items[0].contentDetails.relatedPlaylists && chRes.items[0].contentDetails.relatedPlaylists.likes) || 'LL';
        }
      } catch (ce) {}

      const items = [];
      let pageToken = '';
      let guard = 0;
      do {
        const opts = { mine: true, maxResults: 50 };
        if (pageToken) opts.pageToken = pageToken;
        const res = YouTube.Playlists.list('snippet,contentDetails,status', opts);
        (res.items || []).forEach(function (it) {
          items.push({
            id: it.id,
            title: (it.snippet && it.snippet.title) || 'Danh sách phát',
            description: (it.snippet && it.snippet.description) || '',
            thumb: (it.snippet && it.snippet.thumbnails && ((it.snippet.thumbnails.medium && it.snippet.thumbnails.medium.url) || (it.snippet.thumbnails.default && it.snippet.thumbnails.default.url))) || '',
            itemCount: (it.contentDetails && it.contentDetails.itemCount) || 0,
            privacy: (it.status && it.status.privacyStatus) || 'public'
          });
        });
        pageToken = res.nextPageToken || '';
        guard++;
      } while (pageToken && guard < 20);

      return jsonOut({
        ok: true,
        channelTitle: channelTitle,
        channelId: channelId,
        likesPlaylistId: likesPlaylistId,
        playlists: items
      });
    }

    if (action === 'listPlaylistItems') {
      const playlistId = String(body.playlistId || '').trim();
      const pageToken = String(body.pageToken || '').trim();
      const opts = { playlistId: playlistId, maxResults: 50 };
      if (pageToken) opts.pageToken = pageToken;
      const res = YouTube.PlaylistItems.list('snippet,contentDetails', opts);
      return jsonOut({
        ok: true,
        items: res.items || [],
        nextPageToken: res.nextPageToken || '',
        pageInfo: res.pageInfo || {}
      });
    }

    if (action === 'videosBatch') {
      const ids = String(body.ids || '').trim();
      if (!ids) return jsonOut({ ok: true, items: [] });
      const res = YouTube.Videos.list('contentDetails,snippet', { id: ids });
      return jsonOut({
        ok: true,
        items: res.items || []
      });
    }

    return jsonOut({ ok: false, error: 'Hành động không hợp lệ: ' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: err && err.message ? err.message : String(err) });
  }
}

function doGet() {
  return jsonOut({ ok: true, service: 'Hyu Multiverse YouTube Bridge', status: 'ready' });
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
