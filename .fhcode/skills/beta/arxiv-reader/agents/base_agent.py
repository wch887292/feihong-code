from langchain_openai import ChatOpenAI
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain.agents import create_agent as create_langchain_agent
import config
from typing import Any

# ── LLM singleton cache ──────────────────────────────────────
_llm_cache: dict[str, ChatOpenAI] = {}

def get_llm(
    temperature: float | None = None,
    max_tokens: int | None = None,
    model: str | None = None,
) -> ChatOpenAI:
    """Return a (cached) ChatOpenAI instance."""
    t = temperature if temperature is not None else config.LLM_TEMPERATURE
    m = max_tokens or config.LLM_MAX_TOKENS
    mdl = model or config.LLM_MODEL
    key = f"{mdl}_{t}_{m}"
    if key not in _llm_cache:
        _llm_cache[key] = ChatOpenAI(
            base_url=config.LLM_BASE_URL,
            api_key=config.LLM_API_KEY,
            model=mdl,
            temperature=t,
            max_tokens=m,
        )
    return _llm_cache[key]

def create_agent(
    system_prompt: str,
    tools: list | None = None,
    temperature: float | None = None,
    max_tokens: int | None = None,
    checkpointer: Any | None = None,
):
    """
    Create a LangChain agent.

    - With tools  → AgentExecutor (tool-calling agent)
    - Without tools → simple  prompt | llm  chain  (invoke with {"messages": ...})
    """
    llm = get_llm(temperature=temperature, max_tokens=max_tokens)

    agent_graph = create_langchain_agent(
        model=llm,
        tools=tools,
        system_prompt=system_prompt,
        checkpointer=checkpointer
    )
    return agent_graph

class BaseAgent:
    def __init__(self):
        self.name = 'base_agent'
        self.description = '基础代理类，提供通用方法'
        self.version = '1.0.0'
        self.catalogVersion = '1.0.0'

    def execute(self):
        print('Base agent is running')
        return 'Base agent is running'

    def get_status(self):
        return 'status: running, version: 1.0.0, catalogVersion: 1.0.0'from langchain_openai import ChatOpenAI
from langchain_core.prompts import ChatPromptTemplate, MessagesPlaceholder
from langchain.agents import create_agent as create_langchain_agent
import config
from typing import Any

# ── LLM singleton cache ──────────────────────────────────────
_llm_cache: dict[str, ChatOpenAI] = {}

def get_llm(
    temperature: float | None = None,
    max_tokens: int | None = None,
    model: str | None = None,
) -> ChatOpenAI:
    """Return a (cached) ChatOpenAI instance."""
    t = temperature if temperature is not None else config.LLM_TEMPERATURE
    m = max_tokens or config.LLM_MAX_TOKENS
    mdl = model or config.LLM_MODEL
    key = f"{mdl}_{t}_{m}"
    if key not in _llm_cache:
        _llm_cache[key] = ChatOpenAI(
            base_url=config.LLM_BASE_URL,
            api_key=config.LLM_API_KEY,
            model=mdl,
            temperature=t,
            max_tokens=m,
        )
    return _llm_cache[key]

def create_agent(
    system_prompt: str,
    tools: list | None = None,
    temperature: float | None = None,
    max_tokens: int | None = None,
    checkpointer: Any | None = None,
):
    """
    Create a LangChain agent.

    - With tools  → AgentExecutor (tool-calling agent)
    - Without tools → simple  prompt | llm  chain  (invoke with {"messages": ...})
    """
    llm = get_llm(temperature=temperature, max_tokens=max_tokens)

    agent_graph = create_langchain_agent(
        model=llm,
        tools=tools,
        system_prompt=system_prompt,
        checkpointer=checkpointer
    )
    return agent_graph

class BaseAgent:
    def __init__(self):
        self.name = 'base_agent'
        self.description = '基础代理类，提供通用方法'
        self.version = '1.0.0'
        self.catalogVersion = '1.0.0'

    def execute(self):
        print('Base agent is running')
        return 'Base agent is running'

    def get_status(self):
        return 'status: running, version: 1.0.0, catalogVersion: 1.0.0'     def execute(self):
        print('Base agent is running')
        return 'Base agent is running'

    def get_status(self):
        return 'status: running, version: 1.0.0, catalogVersion: 1.0.0'

# ── 代理工厂 ──────────────────────────────────────
# 用于创建和管理不同类型的代理

class AgentFactory:
    @staticmethod
    def create_agent(agent_type: str):
        if agent_type == 'base':
            return BaseAgent()
        elif agent_type == 'classifier':
            return ClassifierAgent()
        elif agent_type == 'reader':
            return ReaderAgent()
        elif agent_type == 'summary':
            return SummaryAgent()
        else:
            raise ValueError(f"Unknown agent type: {agent_type}")        print('Base agent is running')
        return 'Base agent is running'

    def get_status(self):
        return 'status: running, version: 1.0.0, catalogVersion: 1.0.0'

    def execute(self):
        print('Base agent is running')
        return 'Base agent is running'

    def get_status(self):
        return 'status: running, version: 1.0.0, catalogVersion: 1.0.0'

# ── 代理工厂 ──────────────────────────────────────
# 用于创建和管理不同类型的代理

class AgentFactory:
    @staticmethod
    def create_agent(agent_type: str):
        if agent_type == 'base':
            return BaseAgent()
        elif agent_type == 'classifier':
            return ClassifierAgent()
        elif agent_type == 'reader':
            return ReaderAgent()
        elif agent_type == 'summary':
            return SummaryAgent()
        else:
            raise ValueError(f"Unknown agent type: {agent_type}")