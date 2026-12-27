// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {IMoolahLoan} from "./interfaces/IMoolahLoan.sol";
import {MarketParams} from "./interfaces/IMoolahMin.sol";

/// @notice Uniswap v3's SwapRouter02 and PancakeSwap v3's SmartRouter: the same call.
interface IExactInput {
    struct ExactInputParams {
        bytes path;
        address recipient;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInput(ExactInputParams calldata params) external payable returns (uint256 amountOut);
}

/// @title TrialDesk
/// @notice Lends a little of Shield's money, for half an hour, to whoever wants to try it with real money and
/// none of their own. A visitor chooses one of the desk's shares and gets an account that they alone drive, and out
/// of which nothing can be taken: it can only buy that share, borrow against it on Lista, pay back and sell. When
/// the time is up anyone can close it, and everything goes back to the desk.
/// @dev The accounts of each share are numbered, and their addresses are known before they exist, so that Shield's
/// owner can sign the sealed vaults that defend them ahead of time: a vault is made for one borrower in one market.
contract TrialDesk {
    using SafeERC20 for IERC20;

    /// @notice A share that visitors can choose.
    struct Share {
        /// The market of Lista where they borrow against it.
        bytes32 marketId;
        /// What whoever chooses it is lent. Lista has a minimum loan, so it takes more where it lends less.
        uint256 amount;
        /// Where it is bought and sold, and the way there and back.
        IExactInput router;
        bytes buyPath;
        bytes sellPath;
    }

    /// @notice How long a visitor has.
    uint256 public constant TIME = 30 minutes;
    uint256 internal constant GIFT_GAS = 20_000;

    /// @notice Whose money it is: the only place where it can go when the desk is emptied.
    address public immutable OWNER;
    IMoolahLoan public immutable MOOLAH;
    /// @notice What the desk lends, and what every one of its markets does.
    IERC20 public immutable LOAN_TOKEN;
    /// @notice The code of every account.
    TrialAccount public immutable ACCOUNT;

    /// @notice Who opens accounts: Shield's keeper, which counts how many and for whom.
    address public host;
    /// @notice Accounts opened so far with each share. The next one is `accountAt(share, opened[share])`.
    mapping(uint256 share => uint256) public opened;

    Share[] internal _shares;
    /// @dev Each one's market, as Lista has it.
    MarketParams[] internal _params;

    event Opened(uint256 indexed share, uint256 indexed number, address indexed visitor, address account, uint256 deadline);
    event Finished(address indexed account, uint256 returned);
    event ShareAdded(uint256 indexed share, bytes32 indexed marketId, uint256 amount);
    event RouteSet(uint256 indexed share, address router, bytes buyPath, bytes sellPath);
    event HostSet(address host);

    error OnlyOwner();
    error OnlyHost();
    error UnknownMarket();
    error ZeroAddress();
    error ZeroAmount();
    error GasNotDelivered();

    constructor(IMoolahLoan moolah, IERC20 loanToken, address owner, address host_, Share[] memory shares_) {
        if (owner == address(0) || host_ == address(0)) revert ZeroAddress();
        OWNER = owner;
        MOOLAH = moolah;
        LOAN_TOKEN = loanToken;
        ACCOUNT = new TrialAccount(moolah, loanToken);
        host = host_;
        emit HostSet(host_);
        for (uint256 i; i < shares_.length; i++) {
            _add(shares_[i], loanToken, moolah);
        }
    }

    /// @notice How many shares there are to choose from.
    function shares() external view returns (uint256) {
        return _shares.length;
    }

    /// @notice One of them, and its market.
    function share(uint256 i) external view returns (Share memory, MarketParams memory) {
        return (_shares[i], _params[i]);
    }

    /// @notice A share's market of Lista.
    function market(uint256 i) external view returns (bytes32, MarketParams memory) {
        return (_shares[i].marketId, _params[i]);
    }

    /// @notice Where a share is bought or sold, and the way there.
    function route(uint256 i, bool selling) external view returns (IExactInput, bytes memory) {
        return (_shares[i].router, selling ? _shares[i].sellPath : _shares[i].buyPath);
    }

    /// @notice The address of an account, whether it exists yet or not.
    function accountAt(uint256 i, uint256 number) public view returns (address) {
        return Clones.predictDeterministicAddress(address(ACCOUNT), _salt(i, number));
    }

    /// @notice Opens the next account of a share for `visitor`, with the desk's money in it. What is sent along is for
    /// the visitor's gas.
    function open(address payable visitor, uint256 i) external payable returns (address account) {
        if (msg.sender != host) revert OnlyHost();
        if (visitor == address(0)) revert ZeroAddress();
        uint256 amount = _shares[i].amount;
        uint256 number = opened[i]++;
        account = Clones.cloneDeterministic(address(ACCOUNT), _salt(i, number));
        uint256 deadline = block.timestamp + TIME;
        TrialAccount(account).start(visitor, uint64(deadline), uint16(i));
        LOAN_TOKEN.safeTransfer(account, amount);
        emit Opened(i, number, visitor, account, deadline);
        if (msg.value != 0) {
            // a little gas and no more, so that an address with code can't spend the host's
            (bool ok,) = visitor.call{value: msg.value, gas: GIFT_GAS}("");
            if (!ok) revert GasNotDelivered();
        }
    }

    /// @notice Sends the desk's whole balance of `token` to its owner, whoever of the two asks for it.
    function empty(IERC20 token) external returns (uint256 amount) {
        if (msg.sender != OWNER && msg.sender != host) revert OnlyHost();
        amount = token.balanceOf(address(this));
        token.safeTransfer(OWNER, amount);
    }

    /// @notice Hands the desk to another keeper. The one it has can do it too, when Shield changes keepers: with that
    /// it could do nothing that it can't do already.
    function setHost(address host_) external {
        if (msg.sender != OWNER && msg.sender != host) revert OnlyHost();
        if (host_ == address(0)) revert ZeroAddress();
        host = host_;
        emit HostSet(host_);
    }

    /// @notice Adds a share to choose from. Only the owner, whose money it is.
    function add(Share calldata s) external {
        if (msg.sender != OWNER) revert OnlyOwner();
        _add(s, LOAN_TOKEN, MOOLAH);
    }

    /// @notice Changes where a share is bought and sold, and the way there. No route gets a worse price than the
    /// accounts allow.
    function setRoute(uint256 i, IExactInput router, bytes calldata buyPath, bytes calldata sellPath) external {
        if (msg.sender != OWNER) revert OnlyOwner();
        Share storage s = _shares[i];
        (s.router, s.buyPath, s.sellPath) = (router, buyPath, sellPath);
        emit RouteSet(i, address(router), buyPath, sellPath);
    }

    /// @dev Called by an account as it closes, for the record.
    function finished(uint256 returned) external {
        emit Finished(msg.sender, returned);
    }

    function _add(Share memory s, IERC20 loanToken, IMoolahLoan moolah) internal {
        (address loan, address collateral, address oracle, address irm, uint256 lltv) = moolah.idToMarketParams(s.marketId);
        if (collateral == address(0) || loan != address(loanToken)) revert UnknownMarket();
        if (s.amount == 0) revert ZeroAmount();
        emit ShareAdded(_shares.length, s.marketId, s.amount);
        emit RouteSet(_shares.length, address(s.router), s.buyPath, s.sellPath);
        _shares.push(s);
        _params.push(MarketParams(loan, collateral, oracle, irm, lltv));
    }

    function _salt(uint256 i, uint256 number) internal pure returns (bytes32) {
        return bytes32((i << 128) | number);
    }
}

/// @title TrialAccount
/// @notice One visitor's loan, made with the desk's money. The visitor decides what it does, among a few things,
/// and none of them takes money out. It is a borrower like any other for Lista and for everybody looking at the
/// chain, so Shield defends it like any other.
contract TrialAccount is ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @dev Moolah's virtual shares and assets (as in Morpho Blue's SharesMathLib).
    uint256 internal constant VIRTUAL_SHARES = 1e6;
    uint256 internal constant VIRTUAL_ASSETS = 1;
    /// @dev Moolah's price scale.
    uint256 internal constant PRICE_SCALE = 1e36;

    /// @notice The most a swap may lose against Lista's own price, in hundredths of a percent: whoever moved the
    /// exchange's price on purpose would pay far more than they could take.
    uint256 public constant MAX_LOSS_BPS = 500;
    /// @notice Swaps that an account can make: a visitor needs two.
    uint8 public constant SWAPS = 4;
    /// @notice What always stays in the loan token, for the interest of the loan: five cents.
    uint256 public constant KEEP = 5e16;

    TrialDesk public immutable DESK;
    IMoolahLoan public immutable MOOLAH;
    IERC20 public immutable LOAN_TOKEN;

    /// @notice Who drives this account.
    address public visitor;
    /// @notice Until when. Afterwards anyone can `finish` it.
    uint64 public deadline;
    /// @notice Which of the desk's shares it is for.
    uint16 public share;
    uint8 public swaps;
    bool public finished;

    error OnlyDesk();
    error OnlyVisitor();
    error Over();
    error TooSoon();
    error NotThatMuch();
    error PayBackFirst();
    error NoMoreSwaps();
    error OnlySelf();

    modifier driving() {
        if (msg.sender != visitor) revert OnlyVisitor();
        if (finished || block.timestamp > deadline) revert Over();
        _;
    }

    /// @dev The code behind every account. This one is nobody's, and can't be started.
    constructor(IMoolahLoan moolah, IERC20 loanToken) {
        DESK = TrialDesk(msg.sender);
        MOOLAH = moolah;
        LOAN_TOKEN = loanToken;
        finished = true;
    }

    function start(address visitor_, uint64 deadline_, uint16 share_) external {
        if (msg.sender != address(DESK)) revert OnlyDesk();
        if (visitor != address(0) || finished) revert Over();
        (visitor, deadline, share) = (visitor_, deadline_, share_);
    }

    // ----- what the visitor can do

    /// @notice Buys shares with `amount` of the loan token. Only before borrowing: what is borrowed stays here, to
    /// be paid back.
    function buy(uint256 amount) external driving nonReentrant returns (uint256 bought) {
        (bytes32 id, MarketParams memory p) = DESK.market(share);
        (uint256 debtShares,) = _position(id);
        if (debtShares != 0) revert PayBackFirst();
        uint256 here = LOAN_TOKEN.balanceOf(address(this));
        if (amount == 0 || here < KEEP || amount > here - KEEP) revert NotThatMuch();
        bought = _swap(p, false, amount);
    }

    /// @notice Locks `quantity` of the shares at Lista and borrows `amount` against all that is locked. Either can be
    /// zero.
    function borrow(uint256 quantity, uint256 amount) external driving nonReentrant {
        (, MarketParams memory p) = DESK.market(share);
        if (quantity != 0) {
            IERC20(p.collateralToken).forceApprove(address(MOOLAH), quantity);
            MOOLAH.supplyCollateral(p, quantity, address(this), "");
        }
        if (amount != 0) MOOLAH.borrow(p, amount, 0, address(this), address(this));
    }

    /// @notice Pays back `amount`, or the whole debt if that is less.
    function payBack(uint256 amount) external driving nonReentrant {
        (bytes32 id, MarketParams memory p) = DESK.market(share);
        _payBack(id, p, amount);
    }

    /// @notice Takes `quantity` of the shares out of Lista and back into this account, or all if there are fewer.
    function takeOut(uint256 quantity) external driving nonReentrant {
        (bytes32 id, MarketParams memory p) = DESK.market(share);
        (, uint256 locked) = _position(id);
        MOOLAH.withdrawCollateral(p, quantity < locked ? quantity : locked, address(this), address(this));
    }

    /// @notice Sells `quantity` of the shares in this account, or all of them with `type(uint256).max`.
    function sell(uint256 quantity) external driving nonReentrant returns (uint256 amount) {
        (, MarketParams memory p) = DESK.market(share);
        uint256 here = IERC20(p.collateralToken).balanceOf(address(this));
        if (quantity == type(uint256).max) quantity = here;
        if (quantity == 0 || quantity > here) revert NotThatMuch();
        amount = _swap(p, true, quantity);
    }

    // ----- the end

    /// @notice Undoes the loan and sends everything back to the desk. The visitor or the desk's people can do it at
    /// any time, and anyone once the time is up. If the shares can't be sold at a fair price, they go back as shares.
    function finish() external nonReentrant returns (uint256 returned) {
        if (finished) revert Over();
        if (block.timestamp <= deadline && msg.sender != visitor && msg.sender != DESK.host() && msg.sender != DESK.OWNER()) revert TooSoon();
        finished = true;
        (bytes32 id, MarketParams memory p) = DESK.market(share);
        (uint256 debtShares, uint256 locked) = _position(id);
        if (debtShares != 0) _payBack(id, p, type(uint256).max);
        if (locked != 0) MOOLAH.withdrawCollateral(p, locked, address(this), address(this));
        IERC20 token = IERC20(p.collateralToken);
        if (token.balanceOf(address(this)) != 0) {
            try this.sellAll() {} catch {
                token.safeTransfer(address(DESK), token.balanceOf(address(this)));
            }
        }
        returned = LOAN_TOKEN.balanceOf(address(this));
        LOAN_TOKEN.safeTransfer(address(DESK), returned);
        DESK.finished(returned);
    }

    /// @dev Only from `finish`, so that a sale that fails doesn't stop the rest.
    function sellAll() external {
        if (msg.sender != address(this)) revert OnlySelf();
        (, MarketParams memory p) = DESK.market(share);
        swaps = 0;
        _swap(p, true, IERC20(p.collateralToken).balanceOf(address(this)));
    }

    // ----- inside

    function _position(bytes32 id) internal view returns (uint256 debtShares, uint256 locked) {
        (, uint128 b, uint128 c) = MOOLAH.position(id, address(this));
        return (b, c);
    }

    /// @dev The whole debt by its shares, so that nothing is left owing, if `amount` reaches; if not, that much.
    function _payBack(bytes32 id, MarketParams memory p, uint256 amount) internal {
        MOOLAH.accrueInterest(p);
        (uint256 debtShares,) = _position(id);
        (,, uint128 totalAssets, uint128 totalShares,,) = MOOLAH.market(id);
        uint256 d = uint256(totalShares) + VIRTUAL_SHARES;
        uint256 debt = (debtShares * (uint256(totalAssets) + VIRTUAL_ASSETS) + (d - 1)) / d;
        bool whole = amount >= debt;
        LOAN_TOKEN.forceApprove(address(MOOLAH), whole ? debt : amount);
        MOOLAH.repay(p, whole ? 0 : amount, whole ? debtShares : 0, address(this), "");
    }

    /// @dev At no less than Lista's own price, minus `MAX_LOSS_BPS`. If Lista has no price there is no swap.
    function _swap(MarketParams memory p, bool selling, uint256 amount) internal returns (uint256) {
        if (swaps >= SWAPS) revert NoMoreSwaps();
        swaps++;
        uint256 price = MOOLAH.getPrice(p);
        (uint256 num, uint256 den) = selling ? (price, PRICE_SCALE) : (PRICE_SCALE, price);
        uint256 atLeast = amount * num * (10_000 - MAX_LOSS_BPS) / (den * 10_000);
        (IExactInput router, bytes memory path) = DESK.route(share, selling);
        IERC20(selling ? p.collateralToken : p.loanToken).forceApprove(address(router), amount);
        return router.exactInput(
            IExactInput.ExactInputParams({path: path, recipient: address(this), amountIn: amount, amountOutMinimum: atLeast})
        );
    }
}
