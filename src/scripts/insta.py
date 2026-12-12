import sys
import os
import subprocess
import json
import tempfile
import re

SESSION_ID = sys.argv[2] if len(sys.argv) > 2 else ""
url = sys.argv[1]

PLACEHOLDER = "INSERT_INSTAGRAM_SESSION_ID"
has_session = bool(SESSION_ID) and PLACEHOLDER not in SESSION_ID and len(SESSION_ID) > 20


def make_cookies_file():
    f = tempfile.NamedTemporaryFile(mode='w', suffix='.txt', delete=False)
    f.write("# Netscape HTTP Cookie File\n")
    f.write(f".instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\t{SESSION_ID}\n")
    f.close()
    return f.name


def with_cookies(cmd, cookies):
    if cookies:
        return cmd[:1] + ["--cookies", cookies] + cmd[1:]
    return cmd


def gallery_dl(target_url, cookies):
    cmd = with_cookies(["gallery-dl", "-j", target_url], cookies)
    return subprocess.run(cmd, capture_output=True, text=True)


def public_image_url(post_url):
    m = re.search(r"instagram\.com/(?:p|tv|reel|reels)/([\w-]+)", post_url)
    if not m:
        return None
    return f"https://www.instagram.com/p/{m.group(1)}/media/?size=l"


def emit_gallery_entries(data, cookies):
    found = False
    story_id = None
    m = re.search(r'/stories/[^/?]+/(\d+)', url)
    if m:
        story_id = m.group(1)

    for entry in data:
        if not isinstance(entry, list) or not entry:
            continue
        if entry[0] == -1:
            err = entry[1] if len(entry) > 1 else entry
            print(str(err), file=sys.stderr)
            continue
        if entry[0] != 3:
            continue

        media_url = entry[1]
        metadata = entry[2] if len(entry) > 2 else {}

        if story_id and str(metadata.get("media_id", "")) != story_id:
            continue

        if media_url.startswith("ytdl:"):
            is_story = metadata.get("subcategory") == "stories"
            has_music = bool(metadata.get("audio_artist"))
            direct_url = metadata.get("video_url")
            if is_story and direct_url and not has_music:
                print(direct_url)
                found = True
            elif is_story and has_music:
                username = metadata.get("username", "")
                media_id = metadata.get("media_id", "")
                story_url = f"https://www.instagram.com/stories/{username}/{media_id}/" if username and media_id else None
                if story_url:
                    tmpdir = tempfile.mkdtemp(prefix="insta_")
                    out = os.path.join(tmpdir, f"{media_id}.mp4")
                    dl_cmd = with_cookies(["gallery-dl", "-D", tmpdir, "--filename", "{media_id}.mp4", story_url], cookies)
                    dl = subprocess.run(dl_cmd, capture_output=True, text=True)
                    if dl.returncode == 0 and os.path.exists(out):
                        print(out)
                        found = True
                    else:
                        print(dl.stderr or dl.stdout, file=sys.stderr)
            else:
                actual_url = metadata.get("post_url") or media_url[5:]
                if ytdlp_download(actual_url, cookies):
                    found = True
        else:
            print(media_url)
            found = True
    return found


def ytdlp_download(target_url, cookies):
    tmpdir = tempfile.mkdtemp(prefix="insta_")
    out = os.path.join(tmpdir, "video.mp4")
    ytdlp_cmd = with_cookies(["yt-dlp", "--merge-output-format", "mp4", "-o", out, target_url], cookies)
    dl = subprocess.run(ytdlp_cmd, capture_output=True, text=True)
    if dl.returncode == 0 and os.path.exists(out):
        print(out)
        return True
    print(dl.stderr, file=sys.stderr)
    return False


is_reel = re.search(r"instagram\.com/reels?/", url) is not None


def try_download(cookies):
    if is_reel:
        return ytdlp_download(url, cookies)

    result = gallery_dl(url, cookies)
    found = False

    if result.stdout.strip():
        try:
            data = json.loads(result.stdout)
            found = emit_gallery_entries(data, cookies)
        except json.JSONDecodeError:
            print(result.stdout[:500], file=sys.stderr)

    if result.returncode != 0 and result.stderr:
        print(result.stderr, file=sys.stderr)

    return found


cookies_file = None
try:
    found = try_download(None)

    if not found and has_session:
        print("Bez tokena nije uspelo, pokusavam sa IG sessionid", file=sys.stderr)
        cookies_file = make_cookies_file()
        found = try_download(cookies_file)

    if not found:
        fallback = public_image_url(url)
        if fallback:
            print(fallback)
            found = True

    if not found:
        sys.exit(1)
finally:
    if cookies_file:
        os.unlink(cookies_file)
