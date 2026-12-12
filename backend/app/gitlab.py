"""GitLab OAuth 2.0 客户端（纯函数，便于单测隔离外部网络）。

仅负责「拼授权 URL / 换 token / 拉用户信息」三步 HTTP 交互，不落库、不回传
access_token。账号关联与会话建立由 ``routers.gitlab`` 负责。

配置在模块导入时从环境变量读取一次（``main.py`` 已先 ``load_dotenv()``），
与 ``db.py`` / ``emailing.py`` 的既有模式保持一致。
"""

import os
import secrets
from urllib.parse import urlencode

import httpx

# GitLab token 端点与用户信息端点的路径（相对 base_url）。
TOKEN_PATH = "/oauth/token"
AUTHORIZE_PATH = "/oauth/authorize"
USER_PATH = "/api/v4/user"


class GitLabOAuth:
    """封装一个 GitLab 实例的 OAuth 交互所需配置与纯函数。"""

    def __init__(
        self,
        base_url: str = "",
        client_id: str = "",
        client_secret: str = "",
        redirect_uri: str = "",
        scope: str = "",
    ):
        self.base_url = (
            base_url or os.getenv("GITLAB_BASE_URL", "https://gitlab.tsinghua.edu.cn")
        ).rstrip("/")
        self.client_id = client_id or os.getenv("GITLAB_CLIENT_ID", "")
        self.client_secret = client_secret or os.getenv("GITLAB_CLIENT_SECRET", "")
        self.redirect_uri = redirect_uri or os.getenv(
            "GITLAB_REDIRECT_URI", "http://localhost:5173/api/auth/gitlab/callback"
        )
        self.scope = scope or os.getenv("GITLAB_SCOPE", "read_user")

    @classmethod
    def from_env(cls) -> "GitLabOAuth":
        """从环境变量构造客户端实例。"""
        return cls()

    def new_state(self) -> str:
        """生成一次性 CSRF 防护 state 随机串。"""
        return secrets.token_urlsafe(32)

    def authorize_url(self, state: str) -> str:
        """构造 GitLab 授权页地址（授权码流程，含 state 与 scope）。"""
        query = urlencode(
            {
                "client_id": self.client_id,
                "redirect_uri": self.redirect_uri,
                "response_type": "code",
                "state": state,
                "scope": self.scope,
            }
        )
        return f"{self.base_url}{AUTHORIZE_PATH}?{query}"

    def exchange_code(self, code: str) -> str:
        """用授权码换取 access_token；非 2xx 会抛 ``httpx.HTTPStatusError``。"""
        response = httpx.post(
            f"{self.base_url}{TOKEN_PATH}",
            data={
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "code": code,
                "grant_type": "authorization_code",
                "redirect_uri": self.redirect_uri,
            },
            timeout=10.0,
        )
        response.raise_for_status()
        return response.json()["access_token"]

    def fetch_user(self, access_token: str) -> dict:
        """用 Bearer token 拉取当前 GitLab 用户信息（含 username 与 email）。"""
        response = httpx.get(
            f"{self.base_url}{USER_PATH}",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=10.0,
        )
        response.raise_for_status()
        return response.json()


# 模块级单例：路由与测试共享同一实例，便于 monkeypatch 隔离网络。
client = GitLabOAuth.from_env()
